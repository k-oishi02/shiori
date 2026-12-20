import type { GeoPoint, TripCard } from '../types/trip';

export type TravelMode = 'STRAIGHT' | 'DRIVE' | 'WALK' | 'TRANSIT';

export interface RouteLegResult {
  fromCardId: string;
  toCardId: string;
  mode: TravelMode;
  durationMinutes: number;
  distanceMeters: number;
  path: Array<{ lat: number; lng: number }>;
}

interface CachedLeg {
  durationMinutes: number;
  distanceMeters: number;
  path: Array<{ lat: number; lng: number }>;
  savedAt: number;
}

const ROUTES_CACHE_KEY = 'shiori_studio_routes_v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function decodeEncodedPolyline(encoded: string): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export function formatRouteDuration(minutes: number): string {
  const mins = Math.max(1, Math.round(minutes));
  if (mins < 60) return `${mins}分`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

export function formatRouteDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)}m`;
  if (meters < 10000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters / 1000)}km`;
}

function readRoutesCache(): Record<string, CachedLeg> {
  try {
    const raw = localStorage.getItem(ROUTES_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CachedLeg>) : {};
  } catch {
    return {};
  }
}

function writeRoutesCache(cache: Record<string, CachedLeg>): void {
  try {
    const now = Date.now();
    const fresh = Object.entries(cache)
      .filter(([, v]) => v && now - v.savedAt < CACHE_TTL_MS)
      .slice(-200);
    localStorage.setItem(ROUTES_CACHE_KEY, JSON.stringify(Object.fromEntries(fresh)));
  } catch {
    // Ignore storage quota errors
  }
}

function legCacheKey(mode: TravelMode, o: GeoPoint, d: GeoPoint): string {
  return `${mode}|${o.lat.toFixed(4)},${o.lng.toFixed(4)}|${d.lat.toFixed(4)},${d.lng.toFixed(4)}`;
}

function parseDurationSeconds(durationStr?: string): number {
  const match = String(durationStr || '').match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) return 0;
  return Number(match[1]);
}

export async function computeDayRoutes(params: {
  cards: TripCard[];
  geoByCardId: Record<string, GeoPoint>;
  mode: TravelMode;
  apiKey: string;
}): Promise<{
  legs: RouteLegResult[];
  fullPath: Array<{ lat: number; lng: number }>;
  apiNotEnabled: boolean;
}> {
  const { cards, geoByCardId, mode, apiKey } = params;
  const mapped = cards
    .map((card) => ({ card, pt: geoByCardId[card.cardId] }))
    .filter((item): item is { card: TripCard; pt: GeoPoint } => Boolean(item.pt));

  const straightPath = mapped.map((m) => ({ lat: m.pt.lat, lng: m.pt.lng }));
  if (mode === 'STRAIGHT' || !apiKey.trim() || mapped.length < 2) {
    return { legs: [], fullPath: straightPath, apiNotEnabled: false };
  }

  const cache = readRoutesCache();
  let cacheDirty = false;
  const legs: RouteLegResult[] = [];
  const fullPath: Array<{ lat: number; lng: number }> = [];
  let apiNotEnabled = false;

  for (let i = 1; i < mapped.length; i++) {
    const prev = mapped[i - 1];
    const curr = mapped[i];
    const key = legCacheKey(mode, prev.pt, curr.pt);
    const cached = cache[key];

    if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS && cached.path.length >= 2) {
      legs.push({
        fromCardId: prev.card.cardId,
        toCardId: curr.card.cardId,
        mode,
        durationMinutes: cached.durationMinutes,
        distanceMeters: cached.distanceMeters,
        path: cached.path,
      });
      fullPath.push(...(fullPath.length > 0 ? cached.path.slice(1) : cached.path));
      continue;
    }

    try {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey.trim(),
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify({
          origin: {
            location: { latLng: { latitude: prev.pt.lat, longitude: prev.pt.lng } },
          },
          destination: {
            location: { latLng: { latitude: curr.pt.lat, longitude: curr.pt.lng } },
          },
          travelMode: mode,
          languageCode: 'ja',
          units: 'METRIC',
        }),
      });

      if (!res.ok) {
        if (res.status === 403 || res.status === 400) {
          apiNotEnabled = true;
          break;
        }
        const seg = [
          { lat: prev.pt.lat, lng: prev.pt.lng },
          { lat: curr.pt.lat, lng: curr.pt.lng },
        ];
        fullPath.push(...(fullPath.length > 0 ? seg.slice(1) : seg));
        continue;
      }

      const data = (await res.json()) as {
        routes?: Array<{
          duration?: string;
          distanceMeters?: number;
          polyline?: { encodedPolyline?: string };
        }>;
      };
      const route = data.routes?.[0];
      if (!route?.polyline?.encodedPolyline) {
        const seg = [
          { lat: prev.pt.lat, lng: prev.pt.lng },
          { lat: curr.pt.lat, lng: curr.pt.lng },
        ];
        fullPath.push(...(fullPath.length > 0 ? seg.slice(1) : seg));
        continue;
      }

      const durationMinutes = Math.max(1, Math.round(parseDurationSeconds(route.duration) / 60));
      const distanceMeters = Math.max(0, Math.round(Number(route.distanceMeters || 0)));
      const path = decodeEncodedPolyline(route.polyline.encodedPolyline);
      if (path.length >= 2) {
        cache[key] = { durationMinutes, distanceMeters, path, savedAt: Date.now() };
        cacheDirty = true;
        legs.push({
          fromCardId: prev.card.cardId,
          toCardId: curr.card.cardId,
          mode,
          durationMinutes,
          distanceMeters,
          path,
        });
        fullPath.push(...(fullPath.length > 0 ? path.slice(1) : path));
      }
    } catch {
      const seg = [
        { lat: prev.pt.lat, lng: prev.pt.lng },
        { lat: curr.pt.lat, lng: curr.pt.lng },
      ];
      fullPath.push(...(fullPath.length > 0 ? seg.slice(1) : seg));
    }
  }

  if (cacheDirty) writeRoutesCache(cache);
  if (apiNotEnabled) {
    return { legs: [], fullPath: straightPath, apiNotEnabled: true };
  }
  return { legs, fullPath: fullPath.length >= 2 ? fullPath : straightPath, apiNotEnabled: false };
}
