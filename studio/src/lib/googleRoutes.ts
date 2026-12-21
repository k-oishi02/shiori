import type { CardTransit, GeoPoint, TransitMode, TripCard } from '../types/trip';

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

export interface LegRouteCandidate {
  id: string;
  mode: TransitMode;
  label: string;
  carrier?: string;
  serviceName?: string;
  departure?: string;
  arrival?: string;
  departureTime?: string;
  arrivalTime?: string;
  durationMinutes: number;
  distanceMeters: number;
  summary: string;
  note?: string;
  transit: CardTransit;
}

interface CachedLeg {
  durationMinutes: number;
  distanceMeters: number;
  path: Array<{ lat: number; lng: number }>;
  savedAt: number;
}

interface TransitStopLike {
  name?: string | null;
}

interface TransitAgencyLike {
  name?: string | null;
}

interface TransitLineLike {
  name?: string | null;
  shortName?: string | null;
  short_name?: string | null;
  agencies?: TransitAgencyLike[] | null;
  vehicle?: {
    type?: string | null;
    name?: string | null;
  } | null;
}

interface TransitDetailsLike {
  stopDetails?: {
    departureStop?: TransitStopLike | null;
    arrivalStop?: TransitStopLike | null;
    departureTime?: Date | string | number | { value?: Date | string | number } | null;
    arrivalTime?: Date | string | number | { value?: Date | string | number } | null;
  } | null;
  transitLine?: TransitLineLike | null;
  departureStop?: TransitStopLike | null;
  arrivalStop?: TransitStopLike | null;
  departure_stop?: TransitStopLike | null;
  arrival_stop?: TransitStopLike | null;
  departureTime?: Date | string | number | { value?: Date | string | number; text?: string } | null;
  arrivalTime?: Date | string | number | { value?: Date | string | number; text?: string } | null;
  departure_time?: Date | string | number | { value?: Date | string | number; text?: string } | null;
  arrival_time?: Date | string | number | { value?: Date | string | number; text?: string } | null;
  line?: TransitLineLike | null;
  headsign?: string | null;
}

interface RouteStepLike {
  travelMode?: string | null;
  travel_mode?: string | null;
  transitDetails?: TransitDetailsLike | null;
  transit?: TransitDetailsLike | null;
}

interface RouteLegLike {
  path?: unknown;
  durationMillis?: number | string | null;
  distanceMeters?: number | string | null;
  duration?: { value?: number } | string | null;
  distance?: { value?: number } | null;
  steps?: RouteStepLike[] | null;
}

interface ComputeRouteItemLike {
  path?: unknown;
  overview_path?: unknown;
  durationMillis?: number | string | null;
  duration?: string | null;
  distanceMeters?: number | string | null;
  legs?: RouteLegLike[] | null;
}

interface RoutesLibraryLike {
  Route?: {
    computeRoutes?: (request: {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      travelMode: MapsJsTravelMode;
      fields: string[];
      departureTime?: Date;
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
      transitOptions?: { departureTime?: Date };
    }) => Promise<{
      routes?: ComputeRouteItemLike[];
    }>;
  };
}

const ROUTES_CACHE_KEY = 'shiori_studio_routes_v2';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const legSearchCache = new Map<string, { savedAt: number; result: { candidates: LegRouteCandidate[]; error: string | null } }>();
const LEG_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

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

function formatTimeHHMM(raw: unknown): string | undefined {
  if (!raw) return undefined;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return `${String(raw.getHours()).padStart(2, '0')}:${String(raw.getMinutes()).padStart(2, '0')}`;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (HHMM_RE.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return `${String(parsed.getHours()).padStart(2, '0')}:${String(parsed.getMinutes()).padStart(2, '0')}`;
    }
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return `${String(parsed.getHours()).padStart(2, '0')}:${String(parsed.getMinutes()).padStart(2, '0')}`;
    }
  }
  if (typeof raw === 'object') {
    const obj = raw as { value?: unknown; text?: unknown };
    if (obj.value !== undefined) return formatTimeHHMM(obj.value);
    if (typeof obj.text === 'string') {
      const m = obj.text.match(/(\d{1,2}):(\d{2})/);
      if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
    }
  }
  return undefined;
}

function classifyTransitVehicleMode(vehicleType?: string | null): TransitMode {
  const v = String(vehicleType || '').toUpperCase();
  if (v === 'BUS' || v === 'INTERCITY_BUS' || v === 'TROLLEYBUS' || v === 'SHARE_TAXI') return 'BUS';
  if (v === 'FERRY') return 'FERRY';
  return 'TRAIN';
}

export function buildSafeTransitDepartureDate(
  tripDate?: string,
  hhmm?: string,
  now: Date = new Date()
): Date | undefined {
  const tMatch = String(hhmm || '').trim().match(HHMM_RE);
  if (!tMatch) return undefined;
  const hh = Number(tMatch[1]);
  const mm = Number(tMatch[2]);

  const dMatch = String(tripDate || '').trim().match(DATE_RE);
  if (dMatch) {
    const target = new Date(Number(dMatch[1]), Number(dMatch[2]) - 1, Number(dMatch[3]), hh, mm, 0, 0);
    if (!Number.isNaN(target.getTime())) {
      const diffDays = (target.getTime() - now.getTime()) / 86_400_000;
      if (diffDays >= -6 && diffDays <= 95) {
        return target;
      }
      // Shift far-future / past dates to the next matching day-of-week within 7 days
      // so Routes API accepts departureTime while keeping weekday/weekend schedules.
      const rolled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
      const dayDelta = (target.getDay() - rolled.getDay() + 7) % 7;
      rolled.setDate(rolled.getDate() + (dayDelta === 0 && rolled.getTime() < now.getTime() ? 7 : dayDelta));
      return rolled;
    }
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
  if (today.getTime() < now.getTime()) {
    today.setDate(today.getDate() + 1);
  }
  return today;
}

function extractRouteMetrics(route: ComputeRouteItemLike): { durationMinutes: number; distanceMeters: number } {
  const leg0 = route.legs?.[0];
  let durationMillis = 0;
  if (route.durationMillis != null) {
    durationMillis = Number(route.durationMillis);
  } else if (route.duration) {
    durationMillis = parseDurationSeconds(route.duration) * 1000;
  } else if (leg0?.durationMillis != null) {
    durationMillis = Number(leg0.durationMillis);
  } else if (typeof leg0?.duration === 'object' && leg0.duration?.value != null) {
    durationMillis = Number(leg0.duration.value) * 1000;
  } else if (typeof leg0?.duration === 'string') {
    durationMillis = parseDurationSeconds(leg0.duration) * 1000;
  }

  const distanceRaw = route.distanceMeters ?? leg0?.distanceMeters ?? leg0?.distance?.value ?? 0;
  return {
    durationMinutes: Math.max(1, Math.round((Number.isFinite(durationMillis) ? durationMillis : 0) / 60000)),
    distanceMeters: Math.max(0, Math.round(Number(distanceRaw || 0))),
  };
}

function parseTransitDetailsStep(step: RouteStepLike): {
  mode: TransitMode;
  lineName: string;
  carrier?: string;
  headsign?: string;
  departure?: string;
  arrival?: string;
  departureTime?: string;
  arrivalTime?: string;
} | null {
  const td = step.transitDetails || step.transit;
  if (!td) return null;
  const line = td.transitLine || td.line;
  const lineName = String(line?.shortName || line?.short_name || line?.name || '').trim();
  const carrier = String(line?.agencies?.[0]?.name || '').trim() || undefined;
  const headsign = String(td.headsign || '').trim() || undefined;
  const mode = classifyTransitVehicleMode(line?.vehicle?.type);

  const depStop = td.stopDetails?.departureStop || td.departureStop || td.departure_stop;
  const arrStop = td.stopDetails?.arrivalStop || td.arrivalStop || td.arrival_stop;
  const depTime = formatTimeHHMM(
    td.stopDetails?.departureTime ?? td.departureTime ?? td.departure_time
  );
  const arrTime = formatTimeHHMM(
    td.stopDetails?.arrivalTime ?? td.arrivalTime ?? td.arrival_time
  );

  return {
    mode,
    lineName,
    carrier,
    headsign,
    departure: depStop?.name ? String(depStop.name).trim() : undefined,
    arrival: arrStop?.name ? String(arrStop.name).trim() : undefined,
    departureTime: depTime,
    arrivalTime: arrTime,
  };
}

function buildTransitCandidate(
  route: ComputeRouteItemLike,
  idx: number,
  originName?: string,
  destinationName?: string
): LegRouteCandidate {
  const { durationMinutes, distanceMeters } = extractRouteMetrics(route);
  const steps = route.legs?.[0]?.steps || [];
  const transitSteps = steps
    .map(parseTransitDetailsStep)
    .filter((s): s is NonNullable<ReturnType<typeof parseTransitDetailsStep>> => Boolean(s));

  if (transitSteps.length === 0) {
    const label = `公共交通 約${formatRouteDuration(durationMinutes)}`;
    const transit: CardTransit = {
      mode: 'TRAIN',
      ...(originName ? { departure: originName } : {}),
      ...(destinationName ? { arrival: destinationName } : {}),
      bookingStatus: 'none',
    };
    return {
      id: `transit-fallback-${idx}`,
      mode: 'TRAIN',
      label,
      departure: transit.departure,
      arrival: transit.arrival,
      durationMinutes,
      distanceMeters,
      summary: distanceMeters > 0 ? `${label} · ${formatRouteDistance(distanceMeters)}` : label,
      transit,
    };
  }

  const first = transitSteps[0];
  const last = transitSteps[transitSteps.length - 1];
  const primaryMode = first.mode;
  const serviceName = first.lineName
    ? first.headsign
      ? `${first.lineName}（${first.headsign}方面）`
      : first.lineName
    : undefined;
  const transferCount = Math.max(0, transitSteps.length - 1);
  const note =
    transferCount > 0
      ? `乗換${transferCount}回: ${transitSteps
          .map((s) => {
            const depPart = `${s.departure || '出発'}${s.departureTime ? `(${s.departureTime})` : ''}`;
            const arrPart = `${s.arrival || '到着'}${s.arrivalTime ? `(${s.arrivalTime})` : ''}`;
            return `${depPart}→[${s.lineName || '移動'}]→${arrPart}`;
          })
          .join(' / ')}`.slice(0, 200)
      : undefined;

  const transit: CardTransit = {
    mode: primaryMode,
    ...(first.carrier ? { carrier: first.carrier.slice(0, 60) } : {}),
    ...(serviceName ? { serviceName: serviceName.slice(0, 100) } : {}),
    ...(first.departure || originName ? { departure: (first.departure || originName || '').slice(0, 80) } : {}),
    ...(last.arrival || destinationName ? { arrival: (last.arrival || destinationName || '').slice(0, 80) } : {}),
    ...(first.departureTime ? { departureTime: first.departureTime } : {}),
    ...(last.arrivalTime ? { arrivalTime: last.arrivalTime } : {}),
    bookingStatus: 'none',
    ...(note ? { note } : {}),
  };

  const titlePart = first.lineName || (primaryMode === 'BUS' ? 'バス' : primaryMode === 'FERRY' ? '船' : '電車');
  const timePart =
    first.departureTime && last.arrivalTime ? ` ${first.departureTime}→${last.arrivalTime}` : '';
  const transferPart = transferCount > 0 ? ` · 乗換${transferCount}回` : '';
  const summary = `約${formatRouteDuration(durationMinutes)}${timePart}${transferPart}`;

  return {
    id: `transit-${idx}-${primaryMode}`,
    mode: primaryMode,
    label: titlePart,
    carrier: transit.carrier,
    serviceName: transit.serviceName,
    departure: transit.departure,
    arrival: transit.arrival,
    departureTime: transit.departureTime,
    arrivalTime: transit.arrivalTime,
    durationMinutes,
    distanceMeters,
    summary,
    note: transit.note,
    transit,
  };
}

async function resolveRoutesFunctions(mapsApi: GoogleMapsWithRoutesLike): Promise<{
  computeRoutesFn: NonNullable<NonNullable<RoutesLibraryLike['Route']>['computeRoutes']> | null;
  DirectionsServiceCtor: GoogleMapsWithRoutesLike['DirectionsService'] | null;
}> {
  const routesLib =
    typeof mapsApi.importLibrary === 'function'
      ? ((await mapsApi.importLibrary('routes')) as RoutesLibraryLike | undefined)
      : mapsApi.routes;
  return {
    computeRoutesFn: routesLib?.Route?.computeRoutes ?? null,
    DirectionsServiceCtor: typeof mapsApi.DirectionsService === 'function' ? mapsApi.DirectionsService : null,
  };
}

export async function searchLegRoutes(params: {
  origin: GeoPoint;
  destination: GeoPoint;
  originName?: string;
  destinationName?: string;
  tripDate?: string;
  departureTimeHHMM?: string;
}): Promise<{ candidates: LegRouteCandidate[]; error: string | null }> {
  const { origin, destination, originName, destinationName, tripDate, departureTimeHHMM } = params;
  const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}|${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}|${tripDate || ''}|${departureTimeHHMM || ''}`;
  const cached = legSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < LEG_SEARCH_CACHE_TTL_MS) {
    return cached.result;
  }

  const mapsApi =
    typeof window !== 'undefined'
      ? (window.google?.maps as unknown as GoogleMapsWithRoutesLike | undefined)
      : undefined;
  if (!mapsApi) {
    return {
      candidates: [],
      error: 'Google Maps SDK の読み込み完了後にルート検索をお試しください。',
    };
  }

  let computeRoutesFn: NonNullable<NonNullable<RoutesLibraryLike['Route']>['computeRoutes']> | null = null;
  let DirectionsServiceCtor: GoogleMapsWithRoutesLike['DirectionsService'] | null = null;
  try {
    const resolved = await resolveRoutesFunctions(mapsApi);
    computeRoutesFn = resolved.computeRoutesFn;
    DirectionsServiceCtor = resolved.DirectionsServiceCtor;
  } catch (err) {
    const classified = classifyRouteError(err);
    return { candidates: [], error: classified.message || 'ルートライブラリを読み込めませんでした。' };
  }

  if (!computeRoutesFn && !DirectionsServiceCtor) {
    return {
      candidates: [],
      error: 'このバージョンの Google Maps SDK ではルート検索ライブラリを利用できません。',
    };
  }

  const departureDate = buildSafeTransitDepartureDate(tripDate, departureTimeHHMM);
  let fatalError: string | null = null;

  const queryMode = async (mode: MapsJsTravelMode): Promise<ComputeRouteItemLike[]> => {
    try {
      if (computeRoutesFn) {
        const req: {
          origin: { lat: number; lng: number };
          destination: { lat: number; lng: number };
          travelMode: MapsJsTravelMode;
          fields: string[];
          departureTime?: Date;
        } = {
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode: mode,
          fields:
            mode === 'TRANSIT'
              ? ['durationMillis', 'distanceMeters', 'legs']
              : ['durationMillis', 'distanceMeters'],
        };
        if (mode === 'TRANSIT' && departureDate) {
          req.departureTime = departureDate;
        }
        const res = await computeRoutesFn(req);
        return Array.isArray(res?.routes) ? res.routes : [];
      }
      if (DirectionsServiceCtor) {
        const ds = new DirectionsServiceCtor();
        const req: {
          origin: { lat: number; lng: number };
          destination: { lat: number; lng: number };
          travelMode: MapsJsTravelMode;
          transitOptions?: { departureTime?: Date };
        } = {
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode: mode,
        };
        if (mode === 'TRANSIT' && departureDate) {
          req.transitOptions = { departureTime: departureDate };
        }
        const res = await ds.route(req);
        return Array.isArray(res?.routes) ? res.routes : [];
      }
      return [];
    } catch (err) {
      const classified = classifyRouteError(err);
      if (classified.fatal && !fatalError) {
        fatalError = classified.message;
      }
      return [];
    }
  };

  const [transitRoutes, driveRoutes, walkRoutes] = await Promise.all([
    queryMode('TRANSIT'),
    queryMode('DRIVING'),
    queryMode('WALKING'),
  ]);

  const candidates: LegRouteCandidate[] = [];

  transitRoutes.slice(0, 2).forEach((r, idx) => {
    candidates.push(buildTransitCandidate(r, idx, originName, destinationName));
  });

  if (driveRoutes[0]) {
    const { durationMinutes, distanceMeters } = extractRouteMetrics(driveRoutes[0]);
    const transit: CardTransit = {
      mode: 'DRIVE',
      ...(originName ? { departure: originName.slice(0, 80) } : {}),
      ...(destinationName ? { arrival: destinationName.slice(0, 80) } : {}),
      bookingStatus: 'none',
    };
    candidates.push({
      id: 'drive-0',
      mode: 'DRIVE',
      label: '車',
      departure: transit.departure,
      arrival: transit.arrival,
      durationMinutes,
      distanceMeters,
      summary: `約${formatRouteDuration(durationMinutes)}${distanceMeters > 0 ? ` · ${formatRouteDistance(distanceMeters)}` : ''}`,
      transit,
    });
  }

  if (walkRoutes[0]) {
    const { durationMinutes, distanceMeters } = extractRouteMetrics(walkRoutes[0]);
    const transit: CardTransit = {
      mode: 'WALK',
      ...(originName ? { departure: originName.slice(0, 80) } : {}),
      ...(destinationName ? { arrival: destinationName.slice(0, 80) } : {}),
      bookingStatus: 'none',
    };
    candidates.push({
      id: 'walk-0',
      mode: 'WALK',
      label: '徒歩',
      departure: transit.departure,
      arrival: transit.arrival,
      durationMinutes,
      distanceMeters,
      summary: `約${formatRouteDuration(durationMinutes)}${distanceMeters > 0 ? ` · ${formatRouteDistance(distanceMeters)}` : ''}`,
      transit,
    });
  }

  const result = {
    candidates,
    error: candidates.length === 0 ? fatalError || '経路が見つかりませんでした。' : null,
  };
  if (candidates.length > 0) {
    legSearchCache.set(cacheKey, { savedAt: Date.now(), result });
  }
  return result;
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
  let DirectionsServiceCtor: GoogleMapsWithRoutesLike['DirectionsService'] | null = null;

  const ensureRoutesFn = async () => {
    if (routesLibResolved) return { computeRoutesFn, DirectionsServiceCtor };
    routesLibResolved = true;
    const resolved = await resolveRoutesFunctions(mapsApi);
    computeRoutesFn = resolved.computeRoutesFn;
    DirectionsServiceCtor = resolved.DirectionsServiceCtor;
    return resolved;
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
      const { computeRoutesFn: computeRoutes, DirectionsServiceCtor: DirectionsCtor } =
        await ensureRoutesFn();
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
        const metrics = extractRouteMetrics(primaryRoute);
        durationMinutes = metrics.durationMinutes;
        distanceMeters = metrics.distanceMeters;
      } else if (DirectionsCtor) {
        const directions = new DirectionsCtor();
        const response = await directions.route({
          origin: { lat: prev.pt.lat, lng: prev.pt.lng },
          destination: { lat: curr.pt.lat, lng: curr.pt.lng },
          travelMode: mapsTravelMode,
        });
        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute) {
          appendStraightSegment(fullPath, prev.pt, curr.pt);
          continue;
        }
        path = normalizeLatLngList(primaryRoute.overview_path);
        const metrics = extractRouteMetrics(primaryRoute);
        durationMinutes = metrics.durationMinutes;
        distanceMeters = metrics.distanceMeters;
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
