import type { GeoPoint, PlaceSearchResult } from '../types/trip';
import { inferBadgeFromGoogleTypes, isGoogleMapsLoaded } from './googleMaps';

export interface GooglePlaceDetail extends PlaceSearchResult {
  placeId: string;
  website?: string;
  googleMapsUrl?: string;
  phone?: string;
  badge?: string;
}

interface NewAutocompleteApi {
  fetchAutocompleteSuggestions: (req: Record<string, unknown>) => Promise<{
    suggestions?: Array<{
      placePrediction?: {
        placeId?: string;
        mainText?: { text?: string };
        secondaryText?: { text?: string };
        text?: { text?: string };
      };
    }>;
  }>;
}

interface NewPlaceCtor {
  new (opts: { id: string }): {
    fetchFields: (req: { fields: string[] }) => Promise<void>;
    displayName?: string;
    formattedAddress?: string;
    location?: google.maps.LatLng;
    websiteURI?: string;
    googleMapsURI?: string;
    nationalPhoneNumber?: string;
    types?: string[];
  };
}

export async function searchGooglePlaces(
  query: string,
  mapCenter?: { lat: number; lng: number }
): Promise<PlaceSearchResult[]> {
  const q = String(query || '').trim();
  if (q.length < 2 || !isGoogleMapsLoaded() || !window.google?.maps?.places) {
    return [];
  }

  const placesNs = window.google.maps.places as unknown as {
    AutocompleteSuggestion?: NewAutocompleteApi;
    AutocompleteService?: typeof google.maps.places.AutocompleteService;
  };

  // 1. Prefer Places API (New) AutocompleteSuggestion
  if (placesNs.AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
    try {
      const req: Record<string, unknown> = {
        input: q,
        includedRegionCodes: ['jp'],
        language: 'ja',
      };
      if (mapCenter) {
        req.locationBias = {
          center: mapCenter,
          radius: 50000,
        };
      }
      const { suggestions } = await placesNs.AutocompleteSuggestion.fetchAutocompleteSuggestions(req);
      const parsed: PlaceSearchResult[] = [];
      (suggestions || []).slice(0, 8).forEach((s) => {
        const pred = s.placePrediction;
        if (!pred?.placeId) return;
        const name = pred.mainText?.text || pred.text?.text || q;
        const address = pred.secondaryText?.text || pred.text?.text || '';
        parsed.push({
          id: `gplace:${pred.placeId}`,
          name,
          address,
          lat: mapCenter?.lat ?? 35.4581,
          lng: mapCenter?.lng ?? 139.6368,
          source: 'gsi',
        });
      });
      if (parsed.length > 0) return parsed;
    } catch {
      // Fall through to Classic AutocompleteService
    }
  }

  // 2. Fallback to classic AutocompleteService
  if (placesNs.AutocompleteService) {
    try {
      const svc = new placesNs.AutocompleteService();
      const response = await new Promise<google.maps.places.AutocompletePrediction[]>((resolve) => {
        svc.getPlacePredictions(
          {
            input: q,
            componentRestrictions: { country: 'jp' },
            ...(mapCenter
              ? {
                  location: new window.google!.maps.LatLng(mapCenter.lat, mapCenter.lng),
                  radius: 50000,
                }
              : {}),
          },
          (preds, status) => {
            if (status === window.google!.maps.places.PlacesServiceStatus.OK && preds) {
              resolve(preds);
            } else {
              resolve([]);
            }
          }
        );
      });
      return response.slice(0, 8).map((pred) => ({
        id: `gplace:${pred.place_id}`,
        name: pred.structured_formatting?.main_text || pred.description,
        address: pred.structured_formatting?.secondary_text || pred.description,
        lat: mapCenter?.lat ?? 35.4581,
        lng: mapCenter?.lng ?? 139.6368,
        source: 'gsi',
      }));
    } catch {
      return [];
    }
  }

  return [];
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
          address: place.formattedAddress || '',
          lat,
          lng,
          website: place.websiteURI || undefined,
          googleMapsUrl:
            place.googleMapsURI ||
            `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}&query_place_id=${encodeURIComponent(placeId)}`,
          phone: place.nationalPhoneNumber || undefined,
          badge: inferBadgeFromGoogleTypes(place.types || []),
          source: 'gsi',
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
          address: res.formatted_address || '',
          lat,
          lng,
          website: res.website || undefined,
          googleMapsUrl:
            res.url ||
            `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}&query_place_id=${encodeURIComponent(placeId)}`,
          phone: res.formatted_phone_number || undefined,
          badge: inferBadgeFromGoogleTypes(res.types || []),
          source: 'gsi',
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
