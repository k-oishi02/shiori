import type { GeoPoint, MapBoundsRect, PlaceSearchResult } from '../types/trip';
import { inferBadgeFromGoogleTypes, isGoogleMapsLoaded } from './googleMaps';

function buildGoogleMapsPlaceUrl(lat: number, lng: number, placeId?: string): string {
  const base = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
  return placeId && !placeId.startsWith('txt-') && !placeId.startsWith('ctxt-')
    ? `${base}&query_place_id=${encodeURIComponent(placeId)}`
    : base;
}

export interface GooglePlaceDetail extends PlaceSearchResult {
  placeId: string;
  website?: string;
  googleMapsUrl?: string;
  phone?: string;
  badge?: string;
}

export interface SearchAreaOptions {
  mapCenter?: { lat: number; lng: number };
  mapBounds?: MapBoundsRect;
  strictArea?: boolean;
  map?: google.maps.Map | null;
}

interface NewAutocompleteApi {
  fetchAutocompleteSuggestions: (req: Record<string, unknown>) => Promise<{
    suggestions?: Array<{
      placePrediction?: {
        placeId?: string;
        distanceMeters?: number;
        mainText?: { text?: string };
        secondaryText?: { text?: string };
        text?: { text?: string };
      };
    }>;
  }>;
}

interface NewPlaceInstance {
  id?: string;
  fetchFields: (req: { fields: string[] }) => Promise<void>;
  displayName?: string;
  formattedAddress?: string;
  location?: google.maps.LatLng;
  websiteURI?: string;
  googleMapsURI?: string;
  nationalPhoneNumber?: string;
  types?: string[];
}

interface NewPlaceCtor {
  new (opts: { id: string }): NewPlaceInstance;
  searchByText?: (req: Record<string, unknown>) => Promise<{ places?: NewPlaceInstance[] }>;
}

export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatDistanceLabel(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '';
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)}m`;
  if (km < 10) return `${km.toFixed(1)}km`;
  return `${Math.round(km)}km`;
}

export async function searchGooglePlaces(
  query: string,
  options: SearchAreaOptions = {}
): Promise<PlaceSearchResult[]> {
  const q = String(query || '').trim();
  if (q.length < 2 || !isGoogleMapsLoaded() || !window.google?.maps?.places) {
    return [];
  }

  const { mapCenter, mapBounds, strictArea = true } = options;
  const placesNs = window.google.maps.places as unknown as {
    AutocompleteSuggestion?: NewAutocompleteApi;
    AutocompleteService?: typeof google.maps.places.AutocompleteService;
  };

  // 1. Prefer Places API (New) AutocompleteSuggestion with viewport bounds + distanceMeters
  if (placesNs.AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
    const runNew = async (useRestriction: boolean): Promise<PlaceSearchResult[]> => {
      const req: Record<string, unknown> = {
        input: q,
        includedRegionCodes: ['jp'],
        language: 'ja',
      };
      if (mapCenter) {
        req.origin = mapCenter;
      }
      if (mapBounds) {
        if (useRestriction) {
          req.locationRestriction = mapBounds;
        } else {
          req.locationBias = mapBounds;
        }
      } else if (mapCenter) {
        req.locationBias = { center: mapCenter, radius: 15000 };
      }

      const { suggestions } = await placesNs.AutocompleteSuggestion!.fetchAutocompleteSuggestions(req);
      const parsed: PlaceSearchResult[] = [];
      (suggestions || []).slice(0, 8).forEach((s) => {
        const pred = s.placePrediction;
        if (!pred?.placeId) return;
        const name = pred.mainText?.text || pred.text?.text || q;
        const address = pred.secondaryText?.text || pred.text?.text || '';
        const distanceKm =
          typeof pred.distanceMeters === 'number' ? pred.distanceMeters / 1000 : undefined;
        parsed.push({
          id: `gplace:${pred.placeId}`,
          placeId: pred.placeId,
          name,
          address,
          lat: mapCenter?.lat ?? 35.4581,
          lng: mapCenter?.lng ?? 139.6368,
          distanceKm,
          source: 'google',
          coordsPending: true,
        });
      });
      return parsed.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
    };

    try {
      const restricted = await runNew(Boolean(strictArea && mapBounds));
      if (restricted.length > 0) return restricted;
      if (strictArea && mapBounds) {
        const biased = await runNew(false);
        if (biased.length > 0) return biased;
      }
    } catch {
      // Fall through to Classic AutocompleteService
    }
  }

  // 2. Fallback to classic AutocompleteService
  if (placesNs.AutocompleteService) {
    try {
      const svc = new placesNs.AutocompleteService();
      const response = await new Promise<google.maps.places.AutocompletePrediction[]>((resolve) => {
        const req: google.maps.places.AutocompletionRequest = {
          input: q,
          componentRestrictions: { country: 'jp' },
        };
        if (mapCenter) {
          req.origin = new window.google!.maps.LatLng(mapCenter.lat, mapCenter.lng);
        }
        if (mapBounds) {
          req.locationBias = mapBounds;
        } else if (mapCenter) {
          req.locationBias = {
            center: mapCenter,
            radius: 15000,
          };
        }
        svc.getPlacePredictions(req, (preds, status) => {
          if (status === window.google!.maps.places.PlacesServiceStatus.OK && preds) {
            resolve(preds);
          } else {
            resolve([]);
          }
        });
      });
      return response.slice(0, 8).map((pred) => ({
        id: `gplace:${pred.place_id}`,
        placeId: pred.place_id,
        name: pred.structured_formatting?.main_text || pred.description,
        address: pred.structured_formatting?.secondary_text || pred.description,
        lat: mapCenter?.lat ?? 35.4581,
        lng: mapCenter?.lng ?? 139.6368,
        distanceKm:
          typeof pred.distance_meters === 'number' ? pred.distance_meters / 1000 : undefined,
        source: 'google',
        coordsPending: true,
      }));
    } catch {
      return [];
    }
  }

  return [];
}

/**
 * Multi-branch area search for comparing chain stores / candidates directly on the map.
 * Uses Pro-tier fields only (5,000 free calls/month) to stay cost-safe.
 */
export async function searchGooglePlacesInArea(
  query: string,
  options: SearchAreaOptions = {}
): Promise<{ results: GooglePlaceDetail[]; expandedBeyondView: boolean }> {
  const q = String(query || '').trim();
  if (q.length < 1 || !isGoogleMapsLoaded() || !window.google?.maps?.places) {
    return { results: [], expandedBeyondView: false };
  }

  const { mapCenter, mapBounds, strictArea = true, map } = options;
  const placesNs = window.google.maps.places as unknown as {
    Place?: NewPlaceCtor;
    PlacesService?: typeof google.maps.places.PlacesService;
  };

  const sortWithDistance = (items: GooglePlaceDetail[]) =>
    items
      .map((item) => ({
        ...item,
        distanceKm: mapCenter
          ? haversineDistanceKm(mapCenter, { lat: item.lat, lng: item.lng })
          : item.distanceKm,
      }))
      .sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));

  // 1. Places API (New) Place.searchByText
  if (placesNs.Place?.searchByText) {
    const runSearchByText = async (useRestriction: boolean): Promise<GooglePlaceDetail[]> => {
      const req: Record<string, unknown> = {
        textQuery: q,
        fields: ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsURI', 'types'],
        language: 'ja',
        region: 'jp',
        maxResultCount: 12,
      };
      if (mapBounds) {
        if (useRestriction) {
          req.locationRestriction = mapBounds;
        } else {
          req.locationBias = mapBounds;
        }
      } else if (mapCenter) {
        req.locationBias = { center: mapCenter, radius: 15000 };
      }

      const { places } = await placesNs.Place!.searchByText!(req);
      const out: GooglePlaceDetail[] = [];
      (places || []).forEach((p, idx) => {
        if (!p.location) return;
        const lat = p.location.lat();
        const lng = p.location.lng();
        const pid = p.id || `txt-${idx}-${lat.toFixed(5)}-${lng.toFixed(5)}`;
        out.push({
          id: `gplace:${pid}`,
          placeId: pid,
          name: p.displayName || q,
          address: String(p.formattedAddress || '').replace(/^日本、\s*/, ''),
          lat,
          lng,
          googleMapsUrl: buildGoogleMapsPlaceUrl(lat, lng, pid),
          badge: inferBadgeFromGoogleTypes(p.types || [], p.displayName || q),
          source: 'google',
        });
      });
      return sortWithDistance(out);
    };

    try {
      const first = await runSearchByText(Boolean(strictArea && mapBounds));
      if (first.length > 0) {
        return { results: first, expandedBeyondView: false };
      }
      if (strictArea && mapBounds) {
        const expanded = await runSearchByText(false);
        return { results: expanded, expandedBeyondView: expanded.length > 0 };
      }
      return { results: [], expandedBeyondView: false };
    } catch {
      // Fall through to Classic TextSearch
    }
  }

  // 2. Classic PlacesService.textSearch fallback
  if (placesNs.PlacesService) {
    try {
      const service = new placesNs.PlacesService(map || document.createElement('div'));
      const res = await new Promise<google.maps.places.PlaceResult[]>((resolve) => {
        service.textSearch(
          {
            query: q,
            language: 'ja',
            ...(mapBounds ? { bounds: mapBounds } : {}),
          },
          (items, status) => {
            if (status === window.google!.maps.places.PlacesServiceStatus.OK && items) {
              resolve(items);
            } else {
              resolve([]);
            }
          }
        );
      });
      const out: GooglePlaceDetail[] = [];
      res.slice(0, 12).forEach((item, idx) => {
        if (!item.geometry?.location) return;
        const lat = item.geometry.location.lat();
        const lng = item.geometry.location.lng();
        const pid = item.place_id || `ctxt-${idx}-${lat.toFixed(5)}-${lng.toFixed(5)}`;
        out.push({
          id: `gplace:${pid}`,
          placeId: pid,
          name: item.name || q,
          address: String(item.formatted_address || '').replace(/^日本、\s*/, ''),
          lat,
          lng,
          googleMapsUrl: buildGoogleMapsPlaceUrl(lat, lng, pid),
          badge: inferBadgeFromGoogleTypes(item.types || [], item.name || q),
          source: 'google',
        });
      });
      return { results: sortWithDistance(out), expandedBeyondView: false };
    } catch {
      return { results: [], expandedBeyondView: false };
    }
  }

  return { results: [], expandedBeyondView: false };
}

export async function fetchGooglePlaceDetails(
  placeId: string,
  map?: google.maps.Map | null
): Promise<GooglePlaceDetail | null> {
  if (!placeId || !isGoogleMapsLoaded() || !window.google?.maps?.places) {
    return null;
  }

  const placesNs = window.google.maps.places as unknown as {
    Place?: NewPlaceCtor;
    PlacesService?: typeof google.maps.places.PlacesService;
  };

  // 1. Try Places API (New)
  if (placesNs.Place) {
    try {
      const place = new placesNs.Place({ id: placeId });
      await place.fetchFields({
        fields: [
          'displayName',
          'formattedAddress',
          'location',
          'websiteURI',
          'googleMapsURI',
          'nationalPhoneNumber',
          'types',
        ],
      });
      if (place.location) {
        const lat = place.location.lat();
        const lng = place.location.lng();
        return {
          id: `gplace:${placeId}`,
          placeId,
          name: place.displayName || '選択したスポット',
          address: String(place.formattedAddress || '').replace(/^日本、\s*/, ''),
          lat,
          lng,
          website: place.websiteURI || undefined,
          googleMapsUrl: buildGoogleMapsPlaceUrl(lat, lng, placeId),
          phone: place.nationalPhoneNumber || undefined,
          badge: inferBadgeFromGoogleTypes(place.types || [], place.displayName || ''),
          source: 'google',
        };
      }
    } catch {
      // Fall through to classic PlacesService
    }
  }

  // 2. Fallback to classic PlacesService
  if (placesNs.PlacesService) {
    try {
      const service = new placesNs.PlacesService(map || document.createElement('div'));
      const res = await new Promise<google.maps.places.PlaceResult | null>((resolve) => {
        service.getDetails(
          {
            placeId,
            fields: [
              'name',
              'formatted_address',
              'geometry',
              'website',
              'url',
              'formatted_phone_number',
              'types',
            ],
            language: 'ja',
          },
          (detail, status) => {
            if (status === window.google!.maps.places.PlacesServiceStatus.OK && detail) {
              resolve(detail);
            } else {
              resolve(null);
            }
          }
        );
      });
      if (res?.geometry?.location) {
        const lat = res.geometry.location.lat();
        const lng = res.geometry.location.lng();
        return {
          id: `gplace:${placeId}`,
          placeId,
          name: res.name || '選択したスポット',
          address: String(res.formatted_address || '').replace(/^日本、\s*/, ''),
          lat,
          lng,
          website: res.website || undefined,
          googleMapsUrl: buildGoogleMapsPlaceUrl(lat, lng, placeId),
          phone: res.formatted_phone_number || undefined,
          badge: inferBadgeFromGoogleTypes(res.types || [], res.name || ''),
          source: 'google',
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function geocodeWithGoogle(query: string): Promise<GeoPoint | null> {
  if (!query.trim() || !isGoogleMapsLoaded() || !window.google?.maps?.Geocoder) {
    return null;
  }
  try {
    const geocoder = new window.google.maps.Geocoder();
    const res = await geocoder.geocode({ address: query, region: 'jp', language: 'ja' });
    const first = res.results?.[0];
    if (!first?.geometry?.location) return null;
    return {
      lat: first.geometry.location.lat(),
      lng: first.geometry.location.lng(),
      displayName: first.formatted_address,
      source: 'google',
    };
  } catch {
    return null;
  }
}

export async function reverseGeocodeWithGoogle(
  lat: number,
  lng: number
): Promise<{ name: string; address: string } | null> {
  if (!isGoogleMapsLoaded() || !window.google?.maps?.Geocoder) {
    return null;
  }
  try {
    const geocoder = new window.google.maps.Geocoder();
    const res = await geocoder.geocode({ location: { lat, lng }, language: 'ja' });
    const first = res.results?.[0];
    if (!first) return null;
    const address = String(first.formatted_address || '').replace(/^日本、\s*/, '');
    const shortName =
      first.address_components?.[0]?.long_name ||
      address.split(/[、,]/)[0] ||
      `ピン (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    return { name: shortName, address };
  } catch {
    return null;
  }
}
