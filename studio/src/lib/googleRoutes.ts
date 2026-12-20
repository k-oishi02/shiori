import type { GeoPoint, TripCard } from '../types/trip';

export type TravelMode = 'STRAIGHT' | 'DRIVE' | 'WALK' | 'TRANSIT';
export type MapsJsTravelMode = 'DRIVING' | 'WALKING' | 'TRANSIT';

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

interface ComputeRouteItemLike {
  path?: unknown;
  durationMillis?: number | string | null;
  duration?: string | null;
  distanceMeters?: number | string | null;
  legs?: Array<{
    path?: unknown;
  }>;
}

interface RoutesLibraryLike {
  Route?: {
    computeRoutes?: (request: {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      travelMode: MapsJsTravelMode;
      fields: string[];
    }) => Promise<{ routes?: ComputeRouteItemLike[] }>;
  };
}

interface GoogleMapsWithRoutesLike {
  importLibrary?: (name: string) => Promise<unknown>;
  routes?: RoutesLibraryLike;
  DirectionsService?: new () => {
    route: (request: {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      travelMode: MapsJsTravelMode;
    }) => Promise<{
      routes?: Array<{
        overview_path?: unknown;
        legs?: Array<{
          duration?: { value?: number };
          distance?: { value?: number };
        }>;
      }>;
    }>;
  };
}

const ROUTES_CACHE_KEY = 'shiori_studio_routes_v2';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function toMapsJsTravelMode(mode: Exclude<TravelMode, 'STRAIGHT'>): MapsJsTravelMode {
  switch (mode) {
    case 'DRIVE':
      return 'DRIVING';
    case 'WALK':
      return 'WALKING';
    case 'TRANSIT':
      return 'TRANSIT';
  }
}

export function normalizeLatLngList(raw: unknown): Array<{ lat: number; lng: number }> {
  if (!Array.isArray(raw)) return [];
  const points: Array<{ lat: number; lng: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as {
      lat?: number | (() => number);
      lng?: number | (() => number);
    };
    const lat = typeof candidate.lat === 'function' ? candidate.lat() : candidate.lat;
    const lng = typeof candidate.lng === 'function' ? candidate.lng() : candidate.lng;
    if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
      points.push({ lat, lng });
    }
  }
  return points;
}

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

function parseDurationSeconds(durationStr?: string | null): number {
  const match = String(durationStr || '').match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) return 0;
  return Number(match[1]);
}

function extractErrorText(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as { code?: unknown; status?: unknown; message?: unknown; name?: unknown };
    const parts = [obj.code, obj.status, obj.message]
      .filter((v) => typeof v === 'string' && v.trim().length > 0)
      .map((v) => String(v).trim());
    if (parts.length > 0) return parts.join(': ');
    if (typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  }
  return '';
}

function classifyRouteError(err: unknown): { fatal: boolean; message: string } {
  const raw = extractErrorText(err).replace(/\s+/g, ' ').trim();
  if (/ZERO_RESULTS|NOT_FOUND|NO_ROUTE/i.test(raw)) {
    return { fatal: false, message: '' };
  }
  const shortDetail = raw.length > 80 ? `${raw.slice(0, 77)}...` : raw;
  if (
    /PERMISSION_DENIED|API_KEY_SERVICE_BLOCKED|REQUEST_DENIED|NOT_AUTHORIZED|FORBIDDEN|403|not enabled|not been used/i.test(
      raw
    )
  ) {
    return {
      fatal: true,
      message: `Routes API がブロックされました。Google Cloud で「Routes API」を有効化し、APIキーの「API の制限」に Routes API が含まれているかも確認してください（設定変更後、反映に数分かかる場合があります）。${shortDetail ? ` (${shortDetail})` : ''}`,
    };
  }
  return {
    fatal: true,
    message: `ルート取得エラー: ${shortDetail || '不明なエラー'}`,
  };
}

function appendStraightSegment(
  fullPath: Array<{ lat: number; lng: number }>,
  prev: GeoPoint,
  curr: GeoPoint
): void {
  const seg = [
    { lat: prev.lat, lng: prev.lng },
    { lat: curr.lat, lng: curr.lng },
  ];
  fullPath.push(...(fullPath.length > 0 ? seg.slice(1) : seg));
}

export async function computeDayRoutes(params: {
  cards: TripCard[];
  geoByCardId: Record<string, GeoPoint>;
  mode: TravelMode;
  apiKey?: string;
}): Promise<{
  legs: RouteLegResult[];
  fullPath: Array<{ lat: number; lng: number }>;
  routeError: string | null;
}> {
  const { cards, geoByCardId, mode } = params;
  const mapped = cards
    .map((card) => ({ card, pt: geoByCardId[card.cardId] }))
    .filter((item): item is { card: TripCard; pt: GeoPoint } => Boolean(item.pt));

  const straightPath = mapped.map((m) => ({ lat: m.pt.lat, lng: m.pt.lng }));
  if (mode === 'STRAIGHT' || mapped.length < 2) {
    return { legs: [], fullPath: straightPath, routeError: null };
  }

  const mapsApi =
    typeof window !== 'undefined'
      ? (window.google?.maps as unknown as GoogleMapsWithRoutesLike | undefined)
      : undefined;
  if (!mapsApi) {
    return {
      legs: [],
      fullPath: straightPath,
      routeError: 'Google Maps SDK の読み込み完了後にルートを計算します。',
    };
  }

  const cache = readRoutesCache();
  let cacheDirty = false;
  const legs: RouteLegResult[] = [];
  const fullPath: Array<{ lat: number; lng: number }> = [];
  let routeError: string | null = null;
  let routesLibResolved = false;
  let computeRoutesFn: NonNullable<NonNullable<RoutesLibraryLike['Route']>['computeRoutes']> | null = null;

  const ensureRoutesFn = async () => {
    if (routesLibResolved) return computeRoutesFn;
    routesLibResolved = true;
    const routesLib =
      typeof mapsApi.importLibrary === 'function'
        ? ((await mapsApi.importLibrary('routes')) as RoutesLibraryLike | undefined)
        : mapsApi.routes;
    computeRoutesFn = routesLib?.Route?.computeRoutes ?? null;
    return computeRoutesFn;
  };

  const mapsTravelMode = toMapsJsTravelMode(mode);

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
      const computeRoutes = await ensureRoutesFn();
      let durationMinutes = 0;
      let distanceMeters = 0;
      let path: Array<{ lat: number; lng: number }> = [];

      if (computeRoutes) {
        const response = await computeRoutes({
          origin: { lat: prev.pt.lat, lng: prev.pt.lng },
          destination: { lat: curr.pt.lat, lng: curr.pt.lng },
          travelMode: mapsTravelMode,
          fields: ['path', 'durationMillis', 'distanceMeters'],
        });
        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute) {
          appendStraightSegment(fullPath, prev.pt, curr.pt);
          continue;
        }
        path = normalizeLatLngList(primaryRoute.path || primaryRoute.legs?.[0]?.path);
        const durationMillis =
          primaryRoute.durationMillis != null
            ? Number(primaryRoute.durationMillis)
            : parseDurationSeconds(primaryRoute.duration) * 1000;
        durationMinutes = Math.max(1, Math.round((Number.isFinite(durationMillis) ? durationMillis : 0) / 60000));
        distanceMeters = Math.max(0, Math.round(Number(primaryRoute.distanceMeters || 0)));
      } else if (typeof mapsApi.DirectionsService === 'function') {
        const directions = new mapsApi.DirectionsService();
        const response = await directions.route({
          origin: { lat: prev.pt.lat, lng: prev.pt.lng },
          destination: { lat: curr.pt.lat, lng: curr.pt.lng },
          travelMode: mapsTravelMode,
        });
        const primaryRoute = response?.routes?.[0];
        const primaryLeg = primaryRoute?.legs?.[0];
        if (!primaryRoute) {
          appendStraightSegment(fullPath, prev.pt, curr.pt);
          continue;
        }
        path = normalizeLatLngList(primaryRoute.overview_path);
        durationMinutes = Math.max(1, Math.round(Number(primaryLeg?.duration?.value || 0) / 60));
        distanceMeters = Math.max(0, Math.round(Number(primaryLeg?.distance?.value || 0)));
      } else {
        routeError = 'このバージョンの Google Maps SDK ではルート計算ライブラリを利用できません。';
        break;
      }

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
      } else {
        appendStraightSegment(fullPath, prev.pt, curr.pt);
      }
    } catch (err) {
      const classified = classifyRouteError(err);
      if (!classified.fatal) {
        appendStraightSegment(fullPath, prev.pt, curr.pt);
        continue;
      }
      routeError = classified.message;
      break;
    }
  }

  if (cacheDirty) writeRoutesCache(cache);
  if (routeError) {
    return { legs: [], fullPath: straightPath, routeError };
  }
  return { legs, fullPath: fullPath.length >= 2 ? fullPath : straightPath, routeError: null };
}
