import type { CardTransit, GeoPoint, TransitMode, TransitRouteStep, TripCard } from '../types/trip';
import { matchSeedLandmark } from './geocoder';
import { GEMINI_API_KEY_STORAGE } from './smartExtract';
import {
  buildFerryCurvePath,
  buildFlightArcPath,
  fetchOsmRailPath,
} from './multiModalRoutes';

export type TravelMode = 'AUTO' | 'STRAIGHT' | 'DRIVE' | 'WALK' | 'TRANSIT';
export type MapsJsTravelMode = 'DRIVING' | 'WALKING' | 'TRANSIT';

export interface RouteSegmentDisplay {
  id: string;
  fromCardId: string;
  toCardId: string;
  transitMode: TransitMode | 'STRAIGHT';
  path: Array<{ lat: number; lng: number }>;
  isRealTrack?: boolean;
}

export interface RouteLegResult {
  fromCardId: string;
  toCardId: string;
  mode: TravelMode;
  durationMinutes: number;
  distanceMeters: number;
  path: Array<{ lat: number; lng: number }>;
}

export interface RouteViaStop {
  name: string;
  lat?: number;
  lng?: number;
}

export interface RoutePreviewPayload {
  path: Array<{ lat: number; lng: number }>;
  color: string;
  dashed: boolean;
  label: string;
  meta?: string;
  stops?: Array<{ name: string; lat: number; lng: number }>;
  focusCardIds?: string[];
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
  fareYen?: number;
  fareText?: string;
  transferCount?: number;
  viaStops?: RouteViaStop[];
  highlight?: string;
  path?: Array<{ lat: number; lng: number }>;
  summary: string;
  note?: string;
  isAiEstimate?: boolean;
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
  Geocoder?: new () => {
    geocode: (request: {
      address: string;
      region?: string;
      bounds?: { south: number; west: number; north: number; east: number };
    }) => Promise<{
      results?: Array<{
        geometry?: {
          location?: {
            lat?: number | (() => number);
            lng?: number | (() => number);
          };
        };
      }>;
    }>;
  };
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
const STATION_GEO_CACHE_KEY = 'shiori-station-geo-v1';
const AI_LEG_STEPS_CACHE_KEY = 'shiori-ai-leg-steps-v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_IMPLICIT_WALK_METERS = 35;

const legSearchCache = new Map<string, { savedAt: number; result: { candidates: LegRouteCandidate[]; error: string | null } }>();
const LEG_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const aiTransitCache = new Map<string, { savedAt: number; result: { candidates: LegRouteCandidate[]; error: string | null } }>();
const AI_TRANSIT_CACHE_TTL_MS = 30 * 60 * 1000;
const inFlightStepRequests = new Map<string, Promise<TransitRouteStep[] | null>>();

export function toMapsJsTravelMode(mode: Exclude<TravelMode, 'STRAIGHT' | 'AUTO'>): MapsJsTravelMode {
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

function legCacheKey(
  mode: TravelMode,
  o: { lat: number; lng: number },
  d: { lat: number; lng: number }
): string {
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
  const path = normalizeLatLngList(route.path || route.legs?.[0]?.path || route.overview_path);
  const viaStops: RouteViaStop[] =
    transferCount > 0
      ? transitSteps
          .slice(0, -1)
          .map((s) => s.arrival?.trim() || '')
          .filter((name) => Boolean(name))
          .slice(0, 3)
          .map((name) => ({ name }))
      : [];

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
    transferCount,
    ...(viaStops.length > 0 ? { viaStops } : {}),
    ...(path.length >= 2 ? { path } : {}),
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
              ? ['path', 'durationMillis', 'distanceMeters', 'legs']
              : ['path', 'durationMillis', 'distanceMeters'],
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
    const path = normalizeLatLngList(
      driveRoutes[0].path || driveRoutes[0].legs?.[0]?.path || driveRoutes[0].overview_path
    );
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
      transferCount: 0,
      ...(path.length >= 2 ? { path } : {}),
      summary: `約${formatRouteDuration(durationMinutes)}${distanceMeters > 0 ? ` · ${formatRouteDistance(distanceMeters)}` : ''}`,
      transit,
    });
  }

  if (walkRoutes[0]) {
    const { durationMinutes, distanceMeters } = extractRouteMetrics(walkRoutes[0]);
    const path = normalizeLatLngList(
      walkRoutes[0].path || walkRoutes[0].legs?.[0]?.path || walkRoutes[0].overview_path
    );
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
      fareYen: 0,
      fareText: '無料',
      transferCount: 0,
      ...(path.length >= 2 ? { path } : {}),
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
  if (mode === 'STRAIGHT' || mode === 'AUTO' || mapped.length < 2) {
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

function approxDistMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  return Math.hypot(
    (a.lat - b.lat) * 111000,
    (a.lng - b.lng) * 111000 * Math.cos((a.lat * Math.PI) / 180)
  );
}

function stitchWalkPath(
  raw: Array<{ lat: number; lng: number }>,
  startAnchor: { lat: number; lng: number },
  endAnchor: { lat: number; lng: number }
): Array<{ lat: number; lng: number }> {
  const stitched = raw.slice();
  if (stitched.length === 0) {
    return [
      { lat: startAnchor.lat, lng: startAnchor.lng },
      { lat: endAnchor.lat, lng: endAnchor.lng },
    ];
  }
  if (approxDistMeters(stitched[0], startAnchor) > 5) {
    stitched.unshift({ lat: startAnchor.lat, lng: startAnchor.lng });
  }
  if (approxDistMeters(stitched[stitched.length - 1], endAnchor) > 5) {
    stitched.push({ lat: endAnchor.lat, lng: endAnchor.lng });
  }
  return stitched;
}

function isInRegionBbox(
  pt: { lat: number; lng: number },
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): boolean {
  const pad = Math.max(0.25, Math.hypot(destination.lat - origin.lat, destination.lng - origin.lng) * 1.5);
  const minLat = Math.min(origin.lat, destination.lat) - pad;
  const maxLat = Math.max(origin.lat, destination.lat) + pad;
  const minLng = Math.min(origin.lng, destination.lng) - pad;
  const maxLng = Math.max(origin.lng, destination.lng) + pad;
  return pt.lat >= minLat && pt.lat <= maxLat && pt.lng >= minLng && pt.lng <= maxLng;
}

interface StationGeoCacheEntry {
  lat: number;
  lng: number;
  savedAt: number;
}

function readStationGeoCache(): Record<string, StationGeoCacheEntry> {
  try {
    const raw = localStorage.getItem(STATION_GEO_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, StationGeoCacheEntry>) : {};
  } catch {
    return {};
  }
}

function writeStationGeoCache(cache: Record<string, StationGeoCacheEntry>): void {
  try {
    const now = Date.now();
    const fresh = Object.entries(cache)
      .filter(([, entry]) => entry && now - entry.savedAt < CACHE_TTL_MS)
      .slice(-200);
    localStorage.setItem(STATION_GEO_CACHE_KEY, JSON.stringify(Object.fromEntries(fresh)));
  } catch {
    // Ignore storage quota errors
  }
}

async function resolveTransitWaypoint(
  name: string | undefined,
  origin: GeoPoint,
  destination: GeoPoint,
  mapsApi?: GoogleMapsWithRoutesLike
): Promise<{ lat: number; lng: number } | null> {
  const clean = String(name || '').trim();
  if (!clean) return null;

  const cacheKey = `${clean.toLowerCase()}|${origin.lat.toFixed(2)},${origin.lng.toFixed(2)}|${destination.lat.toFixed(2)},${destination.lng.toFixed(2)}`;
  const cache = readStationGeoCache();
  const cached = cache[cacheKey];
  if (
    cached &&
    Date.now() - cached.savedAt < CACHE_TTL_MS &&
    isInRegionBbox(cached, origin, destination)
  ) {
    return { lat: cached.lat, lng: cached.lng };
  }

  const seed = matchSeedLandmark(clean);
  if (seed && isInRegionBbox(seed, origin, destination)) {
    return { lat: seed.lat, lng: seed.lng };
  }

  if (mapsApi?.Geocoder) {
    const pad = Math.max(0.25, Math.hypot(destination.lat - origin.lat, destination.lng - origin.lng) * 1.5);
    const bounds = {
      south: Math.min(origin.lat, destination.lat) - pad,
      west: Math.min(origin.lng, destination.lng) - pad,
      north: Math.max(origin.lat, destination.lat) + pad,
      east: Math.max(origin.lng, destination.lng) + pad,
    };
    try {
      const geocoder = new mapsApi.Geocoder();
      const res = await geocoder.geocode({ address: clean, region: 'jp', bounds });
      for (const item of res?.results || []) {
        const loc = item?.geometry?.location;
        if (!loc) continue;
        const lat = typeof loc.lat === 'function' ? loc.lat() : loc.lat;
        const lng = typeof loc.lng === 'function' ? loc.lng() : loc.lng;
        if (
          typeof lat === 'number' &&
          typeof lng === 'number' &&
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          isInRegionBbox({ lat, lng }, origin, destination)
        ) {
          cache[cacheKey] = { lat, lng, savedAt: Date.now() };
          writeStationGeoCache(cache);
          return { lat, lng };
        }
      }
    } catch {
      // Ignore geocoder failure and fall back cleanly
    }
  }

  return null;
}

export async function computeAutoMultiModalRoutes(params: {
  cards: TripCard[];
  geoByCardId: Record<string, GeoPoint>;
}): Promise<{
  segments: RouteSegmentDisplay[];
  legs: RouteLegResult[];
  routeError: string | null;
}> {
  const { cards, geoByCardId } = params;
  const mapped = cards
    .map((card) => ({ card, pt: geoByCardId[card.cardId] }))
    .filter((item): item is { card: TripCard; pt: GeoPoint } => Boolean(item.pt));

  if (mapped.length < 2) {
    return { segments: [], legs: [], routeError: null };
  }

  const mapsApi =
    typeof window !== 'undefined'
      ? (window.google?.maps as unknown as GoogleMapsWithRoutesLike | undefined)
      : undefined;
  const cache = readRoutesCache();
  let cacheDirty = false;

  let computeRoutesFn: NonNullable<NonNullable<RoutesLibraryLike['Route']>['computeRoutes']> | null = null;
  let DirectionsServiceCtor: GoogleMapsWithRoutesLike['DirectionsService'] | null = null;
  if (mapsApi) {
    try {
      const resolved = await resolveRoutesFunctions(mapsApi);
      computeRoutesFn = resolved.computeRoutesFn;
      DirectionsServiceCtor = resolved.DirectionsServiceCtor;
    } catch {
      // Fallback smoothly to straight segments for road legs
    }
  }

  const fetchRoadLeg = async (
    originPt: { lat: number; lng: number },
    destPt: { lat: number; lng: number },
    roadMode: 'DRIVE' | 'WALK'
  ): Promise<{ path: Array<{ lat: number; lng: number }>; durationMinutes: number; distanceMeters: number }> => {
    const key = legCacheKey(roadMode, originPt, destPt);
    const cached = cache[key];
    if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS && cached.path.length >= 2) {
      return {
        path: cached.path,
        durationMinutes: cached.durationMinutes,
        distanceMeters: cached.distanceMeters,
      };
    }

    const fallback = {
      path: [
        { lat: originPt.lat, lng: originPt.lng },
        { lat: destPt.lat, lng: destPt.lng },
      ],
      durationMinutes: 0,
      distanceMeters: 0,
    };

    const gMode: MapsJsTravelMode = roadMode === 'WALK' ? 'WALKING' : 'DRIVING';
    try {
      if (computeRoutesFn) {
        const res = await computeRoutesFn({
          origin: { lat: originPt.lat, lng: originPt.lng },
          destination: { lat: destPt.lat, lng: destPt.lng },
          travelMode: gMode,
          fields: ['path', 'durationMillis', 'distanceMeters'],
        });
        const primary = res?.routes?.[0];
        if (!primary) return fallback;
        const path = normalizeLatLngList(primary.path || primary.legs?.[0]?.path);
        const metrics = extractRouteMetrics(primary);
        if (path.length >= 2) {
          cache[key] = { ...metrics, path, savedAt: Date.now() };
          cacheDirty = true;
          return { path, ...metrics };
        }
      } else if (DirectionsServiceCtor) {
        const directions = new DirectionsServiceCtor();
        const res = await directions.route({
          origin: { lat: originPt.lat, lng: originPt.lng },
          destination: { lat: destPt.lat, lng: destPt.lng },
          travelMode: gMode,
        });
        const primary = res?.routes?.[0];
        if (!primary) return fallback;
        const path = normalizeLatLngList(primary.overview_path);
        const metrics = extractRouteMetrics(primary);
        if (path.length >= 2) {
          cache[key] = { ...metrics, path, savedAt: Date.now() };
          cacheDirty = true;
          return { path, ...metrics };
        }
      }
    } catch {
      // Fallback gracefully on individual leg error
    }
    return fallback;
  };

  const renderMultiStepLeg = async (
    steps: TransitRouteStep[],
    prev: { card: TripCard; pt: GeoPoint },
    curr: { card: TripCard; pt: GeoPoint },
    id: string
  ): Promise<RouteSegmentDisplay[] | null> => {
    const validSteps = steps.filter((s) => s && s.mode);
    if (validSteps.length === 0) return null;

    const resolveCoord = async (
      name: string | undefined,
      fallbackLat: number | undefined,
      fallbackLng: number | undefined
    ): Promise<{ lat: number; lng: number } | null> => {
      const fromName = await resolveTransitWaypoint(name, prev.pt, curr.pt, mapsApi);
      if (fromName) return fromName;
      if (
        typeof fallbackLat === 'number' &&
        typeof fallbackLng === 'number' &&
        Number.isFinite(fallbackLat) &&
        Number.isFinite(fallbackLng) &&
        isInRegionBbox({ lat: fallbackLat, lng: fallbackLng }, prev.pt, curr.pt)
      ) {
        return { lat: fallbackLat, lng: fallbackLng };
      }
      return null;
    };

    const subLegs: Array<{
      mode: TransitMode;
      from: { lat: number; lng: number };
      to: { lat: number; lng: number };
    }> = [];

    const nodes: Array<{ lat: number; lng: number }> = new Array(validSteps.length + 1);
    const firstStep = validSteps[0];
    if (firstStep.mode !== 'WALK' && (firstStep.fromName || firstStep.fromLat != null)) {
      const startStation = await resolveCoord(firstStep.fromName, firstStep.fromLat, firstStep.fromLng);
      if (!startStation) return null;
      nodes[0] = startStation;
      if (approxDistMeters(prev.pt, startStation) > MIN_IMPLICIT_WALK_METERS) {
        subLegs.push({ mode: 'WALK', from: { lat: prev.pt.lat, lng: prev.pt.lng }, to: startStation });
      }
    } else {
      nodes[0] = { lat: prev.pt.lat, lng: prev.pt.lng };
    }

    const lastIdx = validSteps.length - 1;
    const lastStep = validSteps[lastIdx];
    let trailingWalk: { mode: TransitMode; from: { lat: number; lng: number }; to: { lat: number; lng: number } } | null = null;
    if (lastStep.mode !== 'WALK' && (lastStep.toName || lastStep.toLat != null)) {
      const endStation = await resolveCoord(lastStep.toName, lastStep.toLat, lastStep.toLng);
      if (!endStation) return null;
      nodes[validSteps.length] = endStation;
      if (approxDistMeters(endStation, curr.pt) > MIN_IMPLICIT_WALK_METERS) {
        trailingWalk = { mode: 'WALK', from: endStation, to: { lat: curr.pt.lat, lng: curr.pt.lng } };
      }
    } else {
      nodes[validSteps.length] = { lat: curr.pt.lat, lng: curr.pt.lng };
    }

    for (let bi = 1; bi < validSteps.length; bi += 1) {
      const left = validSteps[bi - 1];
      const right = validSteps[bi];
      const wpName = left.toName || right.fromName;
      const wp = await resolveCoord(
        wpName,
        left.toLat ?? right.fromLat,
        left.toLng ?? right.fromLng
      );
      if (!wp) return null;
      nodes[bi] = wp;
    }

    for (let si = 0; si < validSteps.length; si += 1) {
      subLegs.push({
        mode: validSteps[si].mode,
        from: nodes[si],
        to: nodes[si + 1],
      });
    }
    if (trailingWalk) {
      subLegs.push(trailingWalk);
    }

    const out: RouteSegmentDisplay[] = [];
    for (let li = 0; li < subLegs.length; li += 1) {
      const sub = subLegs[li];
      if (approxDistMeters(sub.from, sub.to) < 10) continue;
      const segId = `${id}-step-${li}`;
      if (sub.mode === 'WALK') {
        const walk = await fetchRoadLeg(sub.from, sub.to, 'WALK');
        out.push({
          id: segId,
          fromCardId: prev.card.cardId,
          toCardId: curr.card.cardId,
          transitMode: 'WALK',
          path: stitchWalkPath(walk.path, sub.from, sub.to),
        });
      } else if (sub.mode === 'BUS' || sub.mode === 'DRIVE') {
        const road = await fetchRoadLeg(sub.from, sub.to, 'DRIVE');
        out.push({
          id: segId,
          fromCardId: prev.card.cardId,
          toCardId: curr.card.cardId,
          transitMode: sub.mode,
          path: road.path,
        });
      } else if (sub.mode === 'TRAIN') {
        const rail = await fetchOsmRailPath(sub.from, sub.to);
        if (rail.isRealTrack) {
          const [walkIn, walkOut] = await Promise.all([
            rail.accessWalk ? fetchRoadLeg(rail.accessWalk[0], rail.accessWalk[1], 'WALK') : Promise.resolve(null),
            rail.egressWalk ? fetchRoadLeg(rail.egressWalk[0], rail.egressWalk[1], 'WALK') : Promise.resolve(null),
          ]);
          if (walkIn && walkIn.path.length >= 2) {
            out.push({
              id: `${segId}-walk-in`,
              fromCardId: prev.card.cardId,
              toCardId: curr.card.cardId,
              transitMode: 'WALK',
              path: stitchWalkPath(walkIn.path, sub.from, rail.railPath[0]),
            });
          }
          out.push({
            id: `${segId}-rail`,
            fromCardId: prev.card.cardId,
            toCardId: curr.card.cardId,
            transitMode: 'TRAIN',
            path: rail.railPath,
            isRealTrack: true,
          });
          if (walkOut && walkOut.path.length >= 2) {
            out.push({
              id: `${segId}-walk-out`,
              fromCardId: prev.card.cardId,
              toCardId: curr.card.cardId,
              transitMode: 'WALK',
              path: stitchWalkPath(walkOut.path, rail.railPath[rail.railPath.length - 1], sub.to),
            });
          }
        } else {
          out.push({
            id: segId,
            fromCardId: prev.card.cardId,
            toCardId: curr.card.cardId,
            transitMode: 'TRAIN',
            path: rail.railPath,
            isRealTrack: false,
          });
        }
      } else if (sub.mode === 'FERRY') {
        out.push({
          id: segId,
          fromCardId: prev.card.cardId,
          toCardId: curr.card.cardId,
          transitMode: 'FERRY',
          path: buildFerryCurvePath(sub.from, sub.to),
        });
      } else if (sub.mode === 'AIRPLANE') {
        out.push({
          id: segId,
          fromCardId: prev.card.cardId,
          toCardId: curr.card.cardId,
          transitMode: 'AIRPLANE',
          path: buildFlightArcPath(sub.from, sub.to),
        });
      }
    }
    return out.length > 0 ? out : null;
  };

  const pairs = mapped.slice(1).map((curr, idx) => ({ prev: mapped[idx], curr, idx }));
  const resolvedPairs: Array<{ segments: RouteSegmentDisplay[]; leg: RouteLegResult | null }> =
    await Promise.all(
      pairs.map(async ({ prev, curr, idx }): Promise<{ segments: RouteSegmentDisplay[]; leg: RouteLegResult | null }> => {
        const mode: TransitMode | 'STRAIGHT' = curr.card.transit?.mode || 'STRAIGHT';
        const id = `${prev.card.cardId}->${curr.card.cardId}-${idx}`;

        // Priority 1: Use saved routeSteps (from Gemini route search or manual definition)
        if (curr.card.transit?.routeSteps && curr.card.transit.routeSteps.length >= 2) {
          const guided = await renderMultiStepLeg(curr.card.transit.routeSteps, prev, curr, id);
          if (guided && guided.length > 0) {
            return { segments: guided, leg: null };
          }
        }

        if (mode === 'DRIVE' || mode === 'BUS') {
          const road = await fetchRoadLeg(prev.pt, curr.pt, 'DRIVE');
          return {
            segments: [
              {
                id,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: mode,
                path: road.path,
              },
            ],
            leg:
              road.durationMinutes > 0 || road.distanceMeters > 0
                ? {
                    fromCardId: prev.card.cardId,
                    toCardId: curr.card.cardId,
                    mode: 'DRIVE',
                    durationMinutes: road.durationMinutes,
                    distanceMeters: road.distanceMeters,
                    path: road.path,
                  }
                : null,
          };
        }
        if (mode === 'WALK') {
          const walk = await fetchRoadLeg(prev.pt, curr.pt, 'WALK');
          return {
            segments: [
              {
                id,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'WALK',
                path: walk.path,
              },
            ],
            leg:
              walk.durationMinutes > 0 || walk.distanceMeters > 0
                ? {
                    fromCardId: prev.card.cardId,
                    toCardId: curr.card.cardId,
                    mode: 'WALK',
                    durationMinutes: walk.durationMinutes,
                    distanceMeters: walk.distanceMeters,
                    path: walk.path,
                  }
                : null,
          };
        }
        if (mode === 'TRAIN') {
          // Priority 2: Use card.transit.departure / arrival station names (zero Gemini calls)
          const depStation = curr.card.transit?.departure?.trim();
          const arrStation = curr.card.transit?.arrival?.trim();
          if (depStation && arrStation) {
            const guidedByStations = await renderMultiStepLeg(
              [{ mode: 'TRAIN', fromName: depStation, toName: arrStation }],
              prev,
              curr,
              id
            );
            if (guidedByStations && guidedByStations.length > 0) {
              return { segments: guidedByStations, leg: null };
            }
          }

          // Priority 3: Ask Gemini to decompose the TRAIN leg (cached 7 days in localStorage)
          let geminiKey = '';
          try {
            geminiKey = localStorage.getItem(GEMINI_API_KEY_STORAGE)?.trim() || '';
          } catch {
            geminiKey = '';
          }
          if (geminiKey) {
            const aiSteps = await fetchTransitStepsWithGemini({
              originName: prev.card.title || '',
              destinationName: curr.card.title || '',
              origin: prev.pt,
              destination: curr.pt,
              transit: curr.card.transit,
              apiKey: geminiKey,
            });
            if (aiSteps && aiSteps.length > 0) {
              const guidedByAi = await renderMultiStepLeg(aiSteps, prev, curr, id);
              if (guidedByAi && guidedByAi.length > 0) {
                return { segments: guidedByAi, leg: null };
              }
            }
          }

          // Priority 4: Fall back to direct Overpass rail path with station-aware snapping
          const rail = await fetchOsmRailPath(prev.pt, curr.pt);
          if (rail.isRealTrack) {
            const [walkIn, walkOut] = await Promise.all([
              rail.accessWalk ? fetchRoadLeg(rail.accessWalk[0], rail.accessWalk[1], 'WALK') : Promise.resolve(null),
              rail.egressWalk ? fetchRoadLeg(rail.egressWalk[0], rail.egressWalk[1], 'WALK') : Promise.resolve(null),
            ]);
            const segments: RouteSegmentDisplay[] = [];
            if (walkIn && walkIn.path.length >= 2) {
              segments.push({
                id: `${id}-walk-in`,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'WALK',
                path: stitchWalkPath(walkIn.path, prev.pt, rail.railPath[0]),
              });
            }
            segments.push({
              id: `${id}-rail`,
              fromCardId: prev.card.cardId,
              toCardId: curr.card.cardId,
              transitMode: 'TRAIN',
              path: rail.railPath,
              isRealTrack: true,
            });
            if (walkOut && walkOut.path.length >= 2) {
              segments.push({
                id: `${id}-walk-out`,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'WALK',
                path: stitchWalkPath(
                  walkOut.path,
                  rail.railPath[rail.railPath.length - 1],
                  curr.pt
                ),
              });
            }
            return { segments, leg: null };
          }
          return {
            segments: [
              {
                id,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'TRAIN',
                path: rail.railPath,
                isRealTrack: false,
              },
            ],
            leg: null,
          };
        }
        if (mode === 'AIRPLANE') {
          return {
            segments: [
              {
                id,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'AIRPLANE',
                path: buildFlightArcPath(prev.pt, curr.pt),
              },
            ],
            leg: null,
          };
        }
        if (mode === 'FERRY') {
          return {
            segments: [
              {
                id,
                fromCardId: prev.card.cardId,
                toCardId: curr.card.cardId,
                transitMode: 'FERRY',
                path: buildFerryCurvePath(prev.pt, curr.pt),
              },
            ],
            leg: null,
          };
        }
        return {
          segments: [
            {
              id,
              fromCardId: prev.card.cardId,
              toCardId: curr.card.cardId,
              transitMode: 'STRAIGHT',
              path: [
                { lat: prev.pt.lat, lng: prev.pt.lng },
                { lat: curr.pt.lat, lng: curr.pt.lng },
              ],
            },
          ],
          leg: null,
        };
      })
    );

  if (cacheDirty) writeRoutesCache(cache);
  return {
    segments: resolvedPairs.flatMap((r) => r.segments),
    legs: resolvedPairs.map((r) => r.leg).filter((l): l is RouteLegResult => Boolean(l)),
    routeError: null,
  };
}

export function buildGoogleMapsTransitUrl(params: {
  origin?: GeoPoint;
  destination?: GeoPoint;
  originName?: string;
  destinationName?: string;
}): string {
  const query = new URLSearchParams({ api: '1', travelmode: 'transit' });
  const oName = String(params.originName || '').trim();
  const dName = String(params.destinationName || '').trim();
  if (oName) {
    query.set('origin', oName);
  } else if (params.origin) {
    query.set('origin', `${params.origin.lat},${params.origin.lng}`);
  }
  if (dName) {
    query.set('destination', dName);
  } else if (params.destination) {
    query.set('destination', `${params.destination.lat},${params.destination.lng}`);
  }
  return `https://www.google.com/maps/dir/?${query.toString()}`;
}

function normalizeStepMode(raw: unknown): TransitMode {
  const v = String(raw || '').trim().toUpperCase();
  if (['WALK', 'WALKING', 'ON_FOOT', 'FOOT'].includes(v)) return 'WALK';
  if (['DRIVE', 'DRIVING', 'CAR', 'TAXI'].includes(v)) return 'DRIVE';
  if (['AIRPLANE', 'FLIGHT', 'PLANE'].includes(v)) return 'AIRPLANE';
  return normalizeAiTransitMode(v);
}

function parseRouteSteps(rawSteps: unknown): TransitRouteStep[] {
  if (!Array.isArray(rawSteps)) return [];
  const steps: TransitRouteStep[] = [];
  for (const raw of rawSteps) {
    if (steps.length >= 8) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const s = raw as Record<string, unknown>;
    const step: TransitRouteStep = { mode: normalizeStepMode(s.mode) };
    const fromName = String(s.fromName || s.from || '').trim().slice(0, 80);
    const toName = String(s.toName || s.to || '').trim().slice(0, 80);
    const lineName = String(s.lineName || s.line || '').trim().slice(0, 80);
    if (fromName) step.fromName = fromName;
    if (toName) step.toName = toName;
    if (lineName) step.lineName = lineName;
    steps.push(step);
  }
  return steps;
}

function normalizeAiTransitMode(raw: unknown): 'TRAIN' | 'BUS' | 'FERRY' {
  const v = String(raw || '').trim().toUpperCase();
  if (['BUS', 'SHUTTLE', 'HIGHWAY_BUS', 'INTERCITY_BUS', 'TROLLEYBUS', 'SHARE_TAXI'].includes(v)) {
    return 'BUS';
  }
  if (['FERRY', 'SHIP', 'BOAT'].includes(v)) {
    return 'FERRY';
  }
  if (['TRAIN', 'SUBWAY', 'TRAM', 'RAIL', 'SHINKANSEN', 'LIGHT_RAIL'].includes(v)) {
    return 'TRAIN';
  }
  return 'TRAIN';
}

function extractJsonText(rawText: string): string {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return '';
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr >= 0 && lastArr > firstArr && (firstObj < 0 || firstArr < firstObj)) {
    return trimmed.slice(firstArr, lastArr + 1);
  }
  if (firstObj >= 0 && lastObj > firstObj) {
    return trimmed.slice(firstObj, lastObj + 1);
  }
  return trimmed;
}

export function parseGeminiTransitCandidates(
  rawText: string,
  originName?: string,
  destinationName?: string,
  origin?: GeoPoint,
  destination?: GeoPoint
): LegRouteCandidate[] {
  const jsonText = extractJsonText(rawText);
  if (!jsonText) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { candidates?: unknown }).candidates)
      ? (parsed as { candidates: unknown[] }).candidates
      : [];

  const hasBbox = Boolean(origin && destination);
  const minLat = hasBbox ? Math.min(origin!.lat, destination!.lat) : 0;
  const maxLat = hasBbox ? Math.max(origin!.lat, destination!.lat) : 0;
  const minLng = hasBbox ? Math.min(origin!.lng, destination!.lng) : 0;
  const maxLng = hasBbox ? Math.max(origin!.lng, destination!.lng) : 0;
  const latPad = hasBbox ? Math.max(0.15, Math.abs(origin!.lat - destination!.lat) * 1.5) : 0;
  const lngPad = hasBbox ? Math.max(0.15, Math.abs(origin!.lng - destination!.lng) * 1.5) : 0;

  const results: LegRouteCandidate[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawDuration = Number(obj.durationMinutes ?? obj.minutes ?? obj.duration);
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) continue;
    const durationMinutes = Math.min(1440, Math.max(1, Math.round(rawDuration)));
    const mode = normalizeAiTransitMode(obj.mode);
    const defaultLabel = mode === 'BUS' ? 'バス' : mode === 'FERRY' ? '船・フェリー' : '電車';
    const label = String(obj.label || obj.serviceName || obj.route || defaultLabel).trim().slice(0, 100) || defaultLabel;
    const carrier = String(obj.carrier || '').trim().slice(0, 60) || undefined;
    const departure = String(obj.departure || originName || '').trim().slice(0, 80) || undefined;
    const arrival = String(obj.arrival || destinationName || '').trim().slice(0, 80) || undefined;
    const gate = String(obj.gate || '').trim().slice(0, 80) || undefined;
    const rawNote = String(obj.note || '').trim().slice(0, 200) || undefined;
    const highlight = String(obj.highlight || '').trim().slice(0, 24) || undefined;

    const rawFare = obj.fareYen;
    let fareYen: number | undefined;
    if (rawFare !== undefined && rawFare !== null && String(rawFare).trim() !== '') {
      const n = Number(rawFare);
      if (Number.isFinite(n) && n >= 0 && n <= 500000) {
        fareYen = Math.round(n);
      }
    }
    const rawFareText = String(obj.fareText || '').trim().slice(0, 40);
    const fareText =
      rawFareText ||
      (fareYen !== undefined
        ? fareYen === 0
          ? '無料'
          : `約${fareYen.toLocaleString('ja-JP')}円`
        : undefined);

    const rawTransfers = obj.transferCount;
    let transferCount: number | undefined;
    if (rawTransfers !== undefined && rawTransfers !== null && String(rawTransfers).trim() !== '') {
      const n = Number(rawTransfers);
      if (Number.isFinite(n) && n >= 0 && n <= 10) {
        transferCount = Math.round(n);
      }
    }

    const viaStops: RouteViaStop[] = [];
    if (Array.isArray(obj.viaStops)) {
      for (const stop of obj.viaStops) {
        if (viaStops.length >= 3) break;
        if (typeof stop === 'string') {
          const name = stop.trim().slice(0, 50);
          if (name) viaStops.push({ name });
          continue;
        }
        if (stop && typeof stop === 'object') {
          const sObj = stop as Record<string, unknown>;
          const name = String(sObj.name || '').trim().slice(0, 50);
          if (!name) continue;
          const lat = Number(sObj.lat);
          const lng = Number(sObj.lng);
          const coordsValid =
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            lat >= -90 &&
            lat <= 90 &&
            lng >= -180 &&
            lng <= 180 &&
            (!hasBbox ||
              (lat >= minLat - latPad &&
                lat <= maxLat + latPad &&
                lng >= minLng - lngPad &&
                lng <= maxLng + lngPad));
          if (coordsValid) {
            viaStops.push({ name, lat, lng });
          } else {
            viaStops.push({ name });
          }
        }
      }
    }

    const validViaCoords = viaStops
      .filter((s): s is { name: string; lat: number; lng: number } => s.lat != null && s.lng != null)
      .map((s) => ({ lat: s.lat, lng: s.lng }));
    const path =
      origin && destination
        ? [
            { lat: origin.lat, lng: origin.lng },
            ...validViaCoords,
            { lat: destination.lat, lng: destination.lng },
          ]
        : undefined;

    const noteParts: string[] = [];
    if (fareText) noteParts.push(fareText);
    if (transferCount !== undefined) {
      noteParts.push(transferCount === 0 ? '直通' : `乗換${transferCount}回`);
    }
    if (viaStops.length > 0) {
      noteParts.push(`経由: ${viaStops.map((s) => s.name).join('・')}`);
    }
    if (rawNote) {
      const lower = noteParts.join(' ');
      if (!lower.includes(rawNote)) {
        noteParts.push(rawNote);
      }
    }
    const mergedNote = noteParts.length > 0 ? noteParts.join(' / ').slice(0, 200) : undefined;

    const routeSteps = parseRouteSteps(obj.steps);

    const transit: CardTransit = {
      mode,
      serviceName: label,
      ...(carrier ? { carrier } : {}),
      ...(departure ? { departure } : {}),
      ...(arrival ? { arrival } : {}),
      ...(gate ? { gate } : {}),
      ...(mergedNote ? { note: mergedNote } : {}),
      ...(routeSteps.length > 0 ? { routeSteps } : {}),
      bookingStatus: 'none',
    };

    results.push({
      id: `ai-transit-${results.length}`,
      mode,
      label,
      carrier,
      serviceName: label,
      departure,
      arrival,
      durationMinutes,
      distanceMeters: 0,
      ...(fareYen !== undefined ? { fareYen } : {}),
      ...(fareText ? { fareText } : {}),
      ...(transferCount !== undefined ? { transferCount } : {}),
      ...(viaStops.length > 0 ? { viaStops } : {}),
      ...(highlight ? { highlight } : {}),
      ...(path && path.length >= 2 ? { path } : {}),
      summary: `約${formatRouteDuration(durationMinutes)} · AI目安`,
      note: rawNote,
      isAiEstimate: true,
      transit,
    });
    if (results.length >= 3) break;
  }
  return results;
}

export const GEMINI_ACTIVE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-2.5-flash-lite',
] as const;

export function resolveGeminiProviders(): Array<{ baseUrl: string; isVertex: boolean }> {
  return [
    {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      isVertex: false,
    },
    {
      baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models',
      isVertex: true,
    },
  ];
}

export function resolveGeminiGenerateContentEndpoints(
  _apiKey: string,
  model: string = GEMINI_ACTIVE_MODELS[0]
): Array<{ endpoint: string; isVertex: boolean }> {
  return resolveGeminiProviders().map((provider) => ({
    endpoint: `${provider.baseUrl}/${model}:generateContent`,
    isVertex: provider.isVertex,
  }));
}

export function extractGeminiTextFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  const allTexts: string[] = [];
  const answerTexts: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const p = part as { text?: unknown; thought?: unknown };
    if (typeof p.text !== 'string' || !p.text) continue;
    allTexts.push(p.text);
    if (p.thought !== true) {
      answerTexts.push(p.text);
    }
  }
  return (answerTexts.length > 0 ? answerTexts : allTexts).join('\n');
}

async function readGeminiErrorDetail(res: Response): Promise<string> {
  try {
    if (typeof res.json !== 'function') return '';
    const data = await res.json();
    const raw = typeof data?.error?.message === 'string' ? data.error.message : '';
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    return cleaned.slice(0, 140);
  } catch {
    return '';
  }
}

export async function searchTransitWithGemini(params: {
  originName: string;
  destinationName: string;
  apiKey: string;
  origin?: GeoPoint;
  destination?: GeoPoint;
}): Promise<{ candidates: LegRouteCandidate[]; error: string | null }> {
  const key = String(params.apiKey || '').trim();
  if (!key) {
    return { candidates: [], error: 'Gemini APIキーを設定してください。' };
  }
  const oName = String(params.originName || '').trim() || '出発地';
  const dName = String(params.destinationName || '').trim() || '到着地';
  const oCoord = params.origin ? `${params.origin.lat.toFixed(4)},${params.origin.lng.toFixed(4)}` : '';
  const dCoord = params.destination ? `${params.destination.lat.toFixed(4)},${params.destination.lng.toFixed(4)}` : '';
  const cacheKey = `${oName}|${dName}|${oCoord}|${dCoord}`;
  const cached = aiTransitCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < AI_TRANSIT_CACHE_TTL_MS) {
    return cached.result;
  }

  const coordHint = oCoord || dCoord
    ? `\n参考座標: 出発(${oCoord || '不明'}) → 到着(${dCoord || '不明'}) ※同名施設を取り違えないよう座標の地域を優先してください。`
    : '';
  const prompt = `日本国内の公共交通機関（電車・地下鉄・路面電車・路線バス・シャトルバス・フェリー）で次の区間を移動する、特徴の異なる代表的なルート候補を最大3件（手段・経由地・料金・速さの違いが分かるように）、JSONのみで返してください。
出発地: ${oName}
到着地: ${dName}${coordHint}
制約:
- ダイヤ改正や曜日差でズレるため、具体的な発着時刻（HH:MM）は書かず「おおよその所要時間（durationMinutes）」「運賃目安（fareYen / fareText）」「乗換回数（transferCount）」「主な経由地（viaStops: 座標付き最大3件）」を返してください。
- steps には出発地から到着地までの移動手順を順番に配列で入れ、駅名・バス停名は正式名称（例: 大船駅、横浜駅）を使ってください。
- 説明文やコードブロックは不要で、次のJSON形式のみ出力してください:
{"candidates":[{"mode":"BUS|TRAIN|FERRY","label":"路線・手段名","carrier":"運行会社","durationMinutes":25,"fareYen":500,"fareText":"約500円","transferCount":0,"viaStops":[{"name":"経由駅・バス停名","lat":41.7737,"lng":140.7264}],"highlight":"乗換なし直通(12文字以内)","departure":"乗車地/駅/バス停","arrival":"降車地/駅/バス停","gate":"のりば等(任意)","note":"補足(任意)","steps":[{"mode":"WALK|TRAIN|BUS|FERRY|DRIVE|AIRPLANE","fromName":"出発地または乗車駅/バス停","toName":"降車駅/バス停または到着地","lineName":"路線名(任意)"}]}]}`;

  try {
    const { text, lastStatus, lastDetail } = await callGeminiWithFallback(prompt, key);
    if (text !== null) {
      const candidates = parseGeminiTransitCandidates(
        text,
        oName,
        dName,
        params.origin,
        params.destination
      );
      const result = {
        candidates,
        error: candidates.length === 0 ? 'AIから公共交通ルート候補を取得できませんでした。' : null,
      };
      if (candidates.length > 0) {
        aiTransitCache.set(cacheKey, { savedAt: Date.now(), result });
      }
      return result;
    }

    if (lastStatus === 0) {
      return { candidates: [], error: '通信エラーによりAI経路検索を実行できませんでした。' };
    }
    if (lastStatus === 401 || lastStatus === 403) {
      const detailSuffix = lastDetail ? `（${lastDetail}）` : '';
      return {
        candidates: [],
        error: `Gemini APIキーが無効か権限がありません。Google AI Studio の API キー（AQ.... / AIza...）か確認してください。${detailSuffix}`,
      };
    }
    if (lastStatus === 429) {
      const detailSuffix = lastDetail ? `（${lastDetail}）` : '';
      return {
        candidates: [],
        error: `Gemini APIの利用上限に達しました。少し待って再度お試しください。${detailSuffix}`,
      };
    }
    return {
      candidates: [],
      error: `Gemini API エラー (HTTP ${lastStatus}${lastDetail ? `: ${lastDetail}` : ''})`,
    };
  } catch {
    return { candidates: [], error: '通信エラーによりAI経路検索を実行できませんでした。' };
  }
}

interface AiLegStepsCacheEntry {
  steps: TransitRouteStep[];
  savedAt: number;
}

function readAiLegStepsCache(): Record<string, AiLegStepsCacheEntry> {
  try {
    const raw = localStorage.getItem(AI_LEG_STEPS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, AiLegStepsCacheEntry>) : {};
  } catch {
    return {};
  }
}

function writeAiLegStepsCache(cache: Record<string, AiLegStepsCacheEntry>): void {
  try {
    const now = Date.now();
    const fresh = Object.entries(cache)
      .filter(([, entry]) => entry && Array.isArray(entry.steps) && now - entry.savedAt < CACHE_TTL_MS)
      .slice(-120);
    localStorage.setItem(AI_LEG_STEPS_CACHE_KEY, JSON.stringify(Object.fromEntries(fresh)));
  } catch {
    // Ignore storage quota errors
  }
}

async function callGeminiWithFallback(
  prompt: string,
  key: string
): Promise<{ text: string | null; lastStatus: number; lastDetail: string }> {
  const providers = resolveGeminiProviders();
  const invoke = async (endpoint: string, isVertex: boolean, useSearchTool: boolean) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        ...(useSearchTool
          ? { tools: [isVertex ? { googleSearch: {} } : { google_search: {} }] }
          : { generationConfig: { responseMimeType: 'application/json' } }),
      }),
    });

  let lastStatus = 0;
  let lastDetail = '';
  let stopAll = false;

  for (const provider of providers) {
    if (stopAll) break;
    let saw429OnProvider = false;
    for (const model of GEMINI_ACTIVE_MODELS) {
      const endpoint = `${provider.baseUrl}/${model}:generateContent`;
      let res = await invoke(endpoint, provider.isVertex, true);
      if (res.status === 400 || res.status === 403 || res.status === 429) {
        res = await invoke(endpoint, provider.isVertex, false);
      }
      if (res.ok) {
        const data = await res.json();
        return {
          text: extractGeminiTextFromParts(data?.candidates?.[0]?.content?.parts),
          lastStatus: 200,
          lastDetail: '',
        };
      }
      if (res.status === 429) {
        lastStatus = 429;
        lastDetail = await readGeminiErrorDetail(res);
        saw429OnProvider = true;
        continue;
      }
      if (!saw429OnProvider) {
        lastStatus = res.status;
        lastDetail = await readGeminiErrorDetail(res);
      }
      if (res.status === 404) {
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        break;
      }
      stopAll = true;
      break;
    }
    if (saw429OnProvider) {
      break;
    }
  }

  return { text: null, lastStatus, lastDetail };
}

export async function fetchTransitStepsWithGemini(params: {
  originName: string;
  destinationName: string;
  origin: GeoPoint;
  destination: GeoPoint;
  transit?: CardTransit;
  apiKey: string;
}): Promise<TransitRouteStep[] | null> {
  const key = String(params.apiKey || '').trim();
  if (!key) return null;

  const { origin, destination, transit } = params;
  const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}|${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}|${transit?.mode || ''}|${transit?.departure || ''}|${transit?.arrival || ''}|${transit?.serviceName || ''}`;
  const cache = readAiLegStepsCache();
  const cached = cache[cacheKey];
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS && cached.steps.length > 0) {
    return cached.steps;
  }

  const inflight = inFlightStepRequests.get(cacheKey);
  if (inflight) return inflight;

  const hints: string[] = [];
  if (transit?.departure) hints.push(`乗車: ${transit.departure}`);
  if (transit?.arrival) hints.push(`降車: ${transit.arrival}`);
  if (transit?.serviceName) hints.push(`路線/便名: ${transit.serviceName}`);
  if (transit?.note) hints.push(`メモ: ${transit.note}`);
  const hintLine = hints.length > 0 ? `\n補足情報: ${hints.join(' / ')}` : '';

  const prompt = `出発地から到着地までの実際の移動手順を、徒歩・電車・バス・フェリー等の区間ステップに分解してJSONのみで返してください。
出発地: ${params.originName || '出発地'} (${origin.lat.toFixed(4)},${origin.lng.toFixed(4)})
到着地: ${params.destinationName || '到着地'} (${destination.lat.toFixed(4)},${destination.lng.toFixed(4)})${hintLine}
制約:
- 駅名・バス停名は日本の正式名称（例: 大船駅、横浜駅、みなとみらい駅）で記述し、座標は不要です。
- 説明文やコードブロックは不要で、次のJSON形式のみ出力してください:
{"steps":[{"mode":"WALK|TRAIN|BUS|FERRY|DRIVE|AIRPLANE","fromName":"出発地または乗車駅/バス停","toName":"降車駅/バス停または到着地","lineName":"路線名(任意)"}]}`;

  const reqPromise = (async (): Promise<TransitRouteStep[] | null> => {
    try {
      const { text } = await callGeminiWithFallback(prompt, key);
      if (!text) return null;
      const jsonText = extractJsonText(text);
      if (!jsonText) return null;
      const parsed = JSON.parse(jsonText) as unknown;
      const rawSteps = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { steps?: unknown }).steps)
          ? (parsed as { steps: unknown[] }).steps
          : [];
      const steps = parseRouteSteps(rawSteps);
      if (steps.length > 0) {
        const latest = readAiLegStepsCache();
        latest[cacheKey] = { steps, savedAt: Date.now() };
        writeAiLegStepsCache(latest);
        return steps;
      }
      return null;
    } catch {
      return null;
    }
  })().finally(() => {
    inFlightStepRequests.delete(cacheKey);
  });

  inFlightStepRequests.set(cacheKey, reqPromise);
  return reqPromise;
}
