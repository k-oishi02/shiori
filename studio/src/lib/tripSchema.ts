import {
  ATMOSPHERES,
  type AtmosphereId,
  type Candidate,
  type CardReservation,
  type CardTransit,
  type Planning,
  type ReservationStatus,
  type TransitMode,
  type Trip,
  type TripCard,
} from '../types/trip';

export const SHIORI_SCHEMA_VERSION = 2;
export const PLANNING_SCHEMA_VERSION = 3;
export const MAX_PAYLOAD_BYTES = 700_000;
export const MAX_PLANNING_BYTES = 250_000;

const DAY_KEY_PATTERN = /^day\d+$/;
const TRIP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,39}$/;
const TIME_RANGE_PATTERN = /^(\d{2}):(\d{2}) - (\d{2}):(\d{2})$/;
const VALID_CATEGORIES = new Set(['gourmet', 'sightseeing', 'hotel', 'transport', 'other']);
const VALID_PRIORITIES = new Set(['high', 'normal', 'low']);
const VALID_STATUSES = new Set(['draft', 'assigned']);
const VALID_TRANSIT_MODES = new Set<TransitMode>(['TRAIN', 'AIRPLANE', 'BUS', 'FERRY', 'DRIVE', 'WALK']);
const VALID_RESERVATION_STATUSES = new Set<ReservationStatus>(['none', 'required', 'booked']);
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_THEME = { mode: 'auto' as const, accent: '#f4d35e' };
const DEFAULT_FEATURES = { nowMode: true, expenses: true, notifications: false };

function deepClone<T>(value: T): T {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function str(value: unknown, max = 10000): string {
  return String(value ?? '').trim().slice(0, max);
}

function int(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (const ch of String(value)) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(7, '0');
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function cleanHttpsUrl(value: unknown, allowAppScheme = false): string {
  const raw = str(value, 2000);
  if (!raw || /[\x00-\x20\x7f\\]/.test(raw)) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return !parsed.username && !parsed.password && (!parsed.port || parsed.port === '443') ? raw : '';
    }
    const blocked = new Set(['javascript:', 'data:', 'file:', 'blob:', 'about:', 'vbscript:']);
    if (allowAppScheme && !blocked.has(parsed.protocol) && /^[a-z][a-z0-9+.-]{1,31}:$/.test(parsed.protocol)) {
      return raw;
    }
  } catch {
    return '';
  }
  return '';
}

export function isValidHttpsUrl(value: string, maxLen = 2000): boolean {
  if (!value || value.length > maxLen || /[\x00-\x20\x7f\\]/.test(value)) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443');
  } catch {
    return false;
  }
}

export function parseTimeRange(value: unknown): { start: number; end: number } | null {
  const match = str(value, 32).match(TIME_RANGE_PATTERN);
  if (!match) return null;
  const [sh, sm, eh, em] = match.slice(1).map(Number);
  if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null;
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  return end > start ? { start, end } : null;
}

export function formatMinute(value: number): string {
  const minute = ((Math.round(value) % 1440) + 1440) % 1440;
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

export function shiftTimeRange(timeStr: string | undefined, deltaMinutes: number): string {
  const raw = str(timeStr, 32);
  const range = parseTimeRange(raw);
  if (range) {
    const duration = range.end - range.start;
    const nextStart = Math.max(0, Math.min(1439 - duration, range.start + deltaMinutes));
    return `${formatMinute(nextStart)} - ${formatMinute(nextStart + duration)}`;
  }
  const singleMatch = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (singleMatch) {
    const mins = Number(singleMatch[1]) * 60 + Number(singleMatch[2]);
    const nextStart = Math.max(0, Math.min(1379, mins + deltaMinutes));
    return `${formatMinute(nextStart)} - ${formatMinute(nextStart + 60)}`;
  }
  return deltaMinutes >= 0 ? '10:00 - 11:00' : '09:00 - 10:00';
}

export function computeTransitDurationMinutes(
  departureTime?: string,
  arrivalTime?: string
): number | null {
  const dep = str(departureTime, 5);
  const arr = str(arrivalTime, 5);
  if (!HHMM_PATTERN.test(dep) || !HHMM_PATTERN.test(arr)) return null;
  const [dh, dm] = dep.split(':').map(Number);
  const [ah, am] = arr.split(':').map(Number);
  const depMin = dh * 60 + dm;
  const arrMin = ah * 60 + am;
  if (depMin === arrMin) return null;
  const diff = arrMin > depMin ? arrMin - depMin : 1440 - depMin + arrMin;
  return diff > 0 && diff <= 1440 ? diff : null;
}

export function cleanTransit(raw: unknown): CardTransit | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  const modeRaw = str(t.mode, 16).toUpperCase() as TransitMode;
  if (!VALID_TRANSIT_MODES.has(modeRaw)) return undefined;

  const cleaned: CardTransit = { mode: modeRaw };
  const textFields: Array<
    [
      Exclude<
        keyof CardTransit,
        'mode' | 'departureTime' | 'arrivalTime' | 'bookingStatus' | 'bookingUrl' | 'routeSteps'
      >,
      number,
    ]
  > = [
    ['serviceName', 100],
    ['carrier', 60],
    ['departure', 80],
    ['arrival', 80],
    ['gate', 80],
    ['arrivalGate', 80],
    ['seat', 80],
    ['bookingRef', 80],
    ['note', 200],
  ];
  for (const [k, max] of textFields) {
    const val = str(t[k], max);
    if (val) cleaned[k] = val;
  }
  for (const tk of ['departureTime', 'arrivalTime'] as const) {
    const val = str(t[tk], 5);
    if (HHMM_PATTERN.test(val)) cleaned[tk] = val;
  }
  const bStatus = str(t.bookingStatus, 16) as ReservationStatus;
  if (VALID_RESERVATION_STATUSES.has(bStatus)) cleaned.bookingStatus = bStatus;
  const bUrl = cleanHttpsUrl(t.bookingUrl);
  if (bUrl) cleaned.bookingUrl = bUrl;
  if (Array.isArray(t.routeSteps)) {
    const cleanedSteps: NonNullable<CardTransit['routeSteps']> = [];
    for (const rawStep of t.routeSteps) {
      if (cleanedSteps.length >= 8) break;
      if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) continue;
      const s = rawStep as Record<string, unknown>;
      const stepMode = str(s.mode, 16).toUpperCase() as TransitMode;
      if (!VALID_TRANSIT_MODES.has(stepMode)) continue;
      const step: NonNullable<CardTransit['routeSteps']>[number] = { mode: stepMode };
      const fromName = str(s.fromName, 80);
      const toName = str(s.toName, 80);
      const lineName = str(s.lineName, 80);
      if (fromName) step.fromName = fromName;
      if (toName) step.toName = toName;
      if (lineName) step.lineName = lineName;
      const fromLatRaw = s.fromLat;
      const fromLngRaw = s.fromLng;
      const fromLat = Number(fromLatRaw);
      const fromLng = Number(fromLngRaw);
      if (
        fromLatRaw !== undefined &&
        fromLatRaw !== null &&
        String(fromLatRaw).trim() !== '' &&
        fromLngRaw !== undefined &&
        fromLngRaw !== null &&
        String(fromLngRaw).trim() !== '' &&
        Number.isFinite(fromLat) &&
        Number.isFinite(fromLng) &&
        fromLat >= -90 &&
        fromLat <= 90 &&
        fromLng >= -180 &&
        fromLng <= 180
      ) {
        step.fromLat = fromLat;
        step.fromLng = fromLng;
      }
      const toLatRaw = s.toLat;
      const toLngRaw = s.toLng;
      const toLat = Number(toLatRaw);
      const toLng = Number(toLngRaw);
      if (
        toLatRaw !== undefined &&
        toLatRaw !== null &&
        String(toLatRaw).trim() !== '' &&
        toLngRaw !== undefined &&
        toLngRaw !== null &&
        String(toLngRaw).trim() !== '' &&
        Number.isFinite(toLat) &&
        Number.isFinite(toLng) &&
        toLat >= -90 &&
        toLat <= 90 &&
        toLng >= -180 &&
        toLng <= 180
      ) {
        step.toLat = toLat;
        step.toLng = toLng;
      }
      cleanedSteps.push(step);
    }
    if (cleanedSteps.length > 0) cleaned.routeSteps = cleanedSteps;
  }
  return cleaned;
}

export function resolveReservationStatus(reservation?: CardReservation): ReservationStatus {
  if (reservation?.status && VALID_RESERVATION_STATUSES.has(reservation.status)) {
    return reservation.status;
  }
  if (reservation?.number?.trim() || reservation?.url?.trim()) {
    return 'booked';
  }
  return 'none';
}

export function resolveTransitBookingStatus(transit?: CardTransit): ReservationStatus {
  if (transit?.bookingStatus && VALID_RESERVATION_STATUSES.has(transit.bookingStatus)) {
    return transit.bookingStatus;
  }
  if (transit?.bookingRef?.trim()) {
    return 'booked';
  }
  return 'none';
}

export function detectCardHubMode(
  card?: Pick<TripCard, 'badge' | 'title'> | null
): TransitMode | null {
  if (!card) return null;
  const badge = str(card.badge, 40).toUpperCase();
  const title = str(card.title, 120);

  // Disambiguate legacy/generic TRAIN or SPOT badges when the title clearly names another hub.
  if (/空港|airport/i.test(title)) return 'AIRPLANE';
  if (/フェリー|客船ターミナル|桟橋|旅客ターミナル|港$/.test(title)) return 'FERRY';
  if (/バスターミナル|バスタ|バス停/.test(title)) return 'BUS';

  if (badge === 'AIRPLANE') return 'AIRPLANE';
  if (badge === 'FERRY') return 'FERRY';
  if (badge === 'BUS') return 'BUS';
  if (badge === 'TRAIN') return 'TRAIN';

  if (/駅$/.test(title)) return 'TRAIN';
  return null;
}

export function inferHubTransit(
  prevCard?: TripCard | null,
  nextCard?: TripCard | null
): CardTransit | undefined {
  if (!prevCard || !nextCard) return undefined;
  const prevHub = detectCardHubMode(prevCard);
  const nextHub = detectCardHubMode(nextCard);
  if (!prevHub || !nextHub) return undefined;

  let mode: TransitMode;
  let bookingStatus: ReservationStatus = 'none';
  if (prevHub === 'AIRPLANE' && nextHub === 'AIRPLANE') {
    mode = 'AIRPLANE';
    bookingStatus = 'required';
  } else if (prevHub === 'FERRY' && nextHub === 'FERRY') {
    mode = 'FERRY';
    bookingStatus = 'required';
  } else if (prevHub === 'TRAIN' && nextHub === 'TRAIN') {
    mode = 'TRAIN';
  } else if (prevHub === 'BUS' && nextHub === 'BUS') {
    mode = 'BUS';
  } else if (prevHub === 'BUS' || nextHub === 'BUS') {
    mode = 'BUS';
  } else if (prevHub === 'TRAIN' || nextHub === 'TRAIN') {
    mode = 'TRAIN';
  } else {
    mode = 'BUS';
  }

  return {
    mode,
    ...(prevCard.title ? { departure: prevCard.title } : {}),
    ...(nextCard.title ? { arrival: nextCard.title } : {}),
    bookingStatus,
  };
}

export function suggestContextualTransit(
  prevCard?: TripCard | null,
  nextCard?: TripCard | null
): CardTransit | undefined {
  const pair = inferHubTransit(prevCard, nextCard);
  if (pair) return pair;
  const h = detectCardHubMode(prevCard) || detectCardHubMode(nextCard);
  if (!h) return undefined;
  const mode: TransitMode = h === 'AIRPLANE' ? 'BUS' : h;
  return {
    mode,
    ...(prevCard?.title ? { departure: prevCard.title } : {}),
    ...(nextCard?.title ? { arrival: nextCard.title } : {}),
    bookingStatus: 'none',
  };
}

export function suggestNextCardTime(
  prevCard?: TripCard | null,
  options?: { dayDepartureTime?: string; travelMinutes?: number; durationMinutes?: number }
): string {
  const duration = Math.max(15, Math.min(720, options?.durationMinutes ?? 60));
  const travel = Math.max(0, Math.min(720, options?.travelMinutes ?? 0));
  const range = prevCard?.time ? parseTimeRange(prevCard.time) : null;
  if (range) {
    const start = Math.min(23 * 60, range.end + travel);
    const end = Math.min(23 * 60 + 59, start + duration);
    return `${formatMinute(start)} - ${formatMinute(end)}`;
  }
  const dep = str(options?.dayDepartureTime, 5);
  if (HHMM_PATTERN.test(dep)) {
    const [h, m] = dep.split(':').map(Number);
    const start = Math.min(23 * 60, h * 60 + m);
    const end = Math.min(23 * 60 + 59, start + duration);
    return `${formatMinute(start)} - ${formatMinute(end)}`;
  }
  return '10:00 - 11:00';
}

export function shiftTimeRangeToStart(
  existingTime: string | undefined,
  startHHMM: string,
  fallbackDuration = 60
): string | undefined {
  const dep = str(startHHMM, 5);
  if (!HHMM_PATTERN.test(dep)) return existingTime;
  const existing = existingTime ? parseTimeRange(existingTime) : null;
  const duration = existing ? Math.max(15, existing.end - existing.start) : fallbackDuration;
  const [h, m] = dep.split(':').map(Number);
  const start = Math.min(23 * 60 + 45, h * 60 + m);
  const end = Math.min(23 * 60 + 59, start + duration);
  if (end <= start) return existingTime;
  return `${formatMinute(start)} - ${formatMinute(end)}`;
}

export function isGoogleMapsUrl(value: string): boolean {
  if (!isValidHttpsUrl(value, 2048)) return false;
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    const path = u.pathname;
    if (host === 'maps.app.goo.gl') return /^\/[a-zA-Z0-9]+$/.test(path);
    if (host === 'goo.gl') return /^\/maps\/[a-zA-Z0-9]+$/.test(path);
    if (
      host === 'www.google.com' ||
      host === 'google.com' ||
      host === 'www.google.co.jp' ||
      host === 'google.co.jp'
    ) {
      return path === '/maps' || path.startsWith('/maps/');
    }
    if (host === 'maps.google.com' || host === 'maps.google.co.jp') {
      return path === '/' || path === '' || path === '/maps' || path.startsWith('/maps/');
    }
  } catch {
    return false;
  }
  return false;
}

function sanitizeMapQuery(value: unknown): string {
  const trimmed = str(value, 300);
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:|^\/\//.test(trimmed)) return '';
  return trimmed;
}

function resolveMapFields(source: Record<string, unknown>): { mapQuery?: string; mapUrl?: string } {
  const rawQueryFull = str(source.mapQuery || source.mapLabel || '', 2048);
  const rawMapUrl = str(source.mapUrl || source.map || '', 2048);
  const mapUrl = isGoogleMapsUrl(rawMapUrl)
    ? rawMapUrl
    : isGoogleMapsUrl(rawQueryFull)
      ? rawQueryFull
      : '';
  const mapQuery = sanitizeMapQuery(rawQueryFull);
  return {
    ...(mapQuery ? { mapQuery } : {}),
    ...(mapUrl ? { mapUrl } : {}),
  };
}

export function cleanCard(card: Partial<TripCard> | Record<string, unknown>, dayKey = 'day1', index = 0): TripCard {
  const source = card && typeof card === 'object' && !Array.isArray(card) ? (card as Record<string, unknown>) : {};
  const cleaned: Record<string, unknown> = {};
  const fields: Array<[keyof TripCard, number]> = [
    ['time', 17],
    ['badge', 40],
    ['title', 120],
    ['desc', 240],
    ['routeHint', 160],
    ['waypoints', 200],
    ['official', 2000],
    ['officialLabel', 40],
    ['tabelog', 2000],
    ['jalan', 2000],
    ['asoview', 2000],
    ['image', 2000],
  ];
  for (const [key, max] of fields) {
    const value = str(source[key], max);
    if (value) {
      if (key === 'official' || key === 'tabelog' || key === 'jalan' || key === 'asoview' || key === 'image') {
        const safe = cleanHttpsUrl(value);
        if (safe) cleaned[key] = safe;
      } else {
        cleaned[key] = value;
      }
    }
  }

  const mapFields = resolveMapFields(source);
  if (mapFields.mapQuery) cleaned.mapQuery = mapFields.mapQuery;
  if (mapFields.mapUrl) cleaned.mapUrl = mapFields.mapUrl;

  const existingId = str(source.cardId, 80);
  cleaned.cardId = /^[a-z0-9][a-z0-9_-]{5,79}$/i.test(existingId)
    ? existingId
    : `${dayKey}-${String(index + 1).padStart(2, '0')}-${stableHash(`${dayKey}|${String(cleaned.time ?? '')}|${String(cleaned.title ?? '')}`)}`;

  if (Array.isArray(source.links)) {
    const links = source.links
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const l = item as Record<string, unknown>;
        const label = str(l.label, 40);
        const url = cleanHttpsUrl(l.webUrl || l.url);
        if (!label || !url) return null;
        const out: Record<string, unknown> = { label, url };
        if (l.kind === 'route') out.kind = 'route';
        const androidUrl = cleanHttpsUrl(l.androidUrl, true);
        const iosUrl = cleanHttpsUrl(l.iosUrl, true);
        const icon = str(l.icon, 60);
        if (androidUrl) out.androidUrl = androidUrl;
        if (iosUrl) out.iosUrl = iosUrl;
        if (icon) out.icon = icon;
        return out;
      })
      .filter(Boolean);
    if (links.length) cleaned.links = links;
  }

  if (source.expenseShortcut === true) cleaned.expenseShortcut = true;
  const travel = int(source.travelMinutesFromPrevious, 0, 1440);
  if (travel != null) cleaned.travelMinutesFromPrevious = travel;

  if (Array.isArray(source.notifyBeforeMinutes)) {
    const notify = Array.from(
      new Set(
        source.notifyBeforeMinutes
          .map((v) => int(v, 0, 10080))
          .filter((v): v is number => v != null)
      )
    ).sort((a, b) => b - a);
    if (notify.length) cleaned.notifyBeforeMinutes = notify;
  }

  if (source.reservation && typeof source.reservation === 'object' && !Array.isArray(source.reservation)) {
    const r = source.reservation as Record<string, unknown>;
    const reservation: Record<string, string> = {};
    const rFields: Array<[string, number]> = [
      ['number', 120],
      ['name', 120],
      ['phone', 40],
      ['deadline', 40],
      ['note', 240],
    ];
    for (const [k, max] of rFields) {
      const val = str(r[k], max);
      if (val) reservation[k] = val;
    }
    const rStatus = str(r.status, 16) as ReservationStatus;
    if (VALID_RESERVATION_STATUSES.has(rStatus)) reservation.status = rStatus;
    const rUrl = cleanHttpsUrl(r.url);
    if (rUrl) reservation.url = rUrl;
    if (Object.keys(reservation).length) cleaned.reservation = reservation;
  }

  if (source.constraints && typeof source.constraints === 'object' && !Array.isArray(source.constraints)) {
    const c = source.constraints as Record<string, unknown>;
    const constraints: Record<string, unknown> = {};
    for (const k of ['opensAt', 'closesAt', 'reservationAt', 'lastEntryAt', 'departureBy']) {
      const val = str(c[k], 5);
      if (HHMM_PATTERN.test(val)) constraints[k] = val;
    }
    const buffer = int(c.arrivalBufferMinutes, 0, 360);
    if (buffer != null) constraints.arrivalBufferMinutes = buffer;
    if (Object.keys(constraints).length) cleaned.constraints = constraints;
  }

  const transit = cleanTransit(source.transit);
  if (transit) cleaned.transit = transit;

  if (source.timeLocked === true) cleaned.timeLocked = true;
  return cleaned as unknown as TripCard;
}

export function migrateTripToV2(raw: unknown, fallbackId = ''): Trip {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (deepClone(raw) as Record<string, unknown>) : {};
  const rawTheme = source.theme && typeof source.theme === 'object' ? (source.theme as Record<string, unknown>) : {};
  const mode = rawTheme.mode === 'dark' || rawTheme.mode === 'light' || rawTheme.mode === 'auto' ? rawTheme.mode : DEFAULT_THEME.mode;
  const accent = /^#[0-9a-f]{6}$/i.test(str(rawTheme.accent, 7)) ? str(rawTheme.accent, 7) : DEFAULT_THEME.accent;
  const atmosphereRaw = str(rawTheme.atmosphere, 20);
  const atmosphere = atmosphereRaw in ATMOSPHERES ? (atmosphereRaw as AtmosphereId) : undefined;

  const theme: Trip['theme'] = { ...rawTheme, mode, accent };
  delete theme.coverImage;
  if (atmosphere) theme.atmosphere = atmosphere;

  const rawFeatures = source.features && typeof source.features === 'object' ? (source.features as Record<string, unknown>) : {};
  const features: Trip['features'] = { ...DEFAULT_FEATURES };
  for (const [k, v] of Object.entries(rawFeatures)) {
    if (k === 'offline') continue;
    features[k] = v !== false;
  }

  const daySettings: Trip['daySettings'] = {};
  if (source.daySettings && typeof source.daySettings === 'object' && !Array.isArray(source.daySettings)) {
    for (const [dk, val] of Object.entries(source.daySettings as Record<string, unknown>)) {
      if (!DAY_KEY_PATTERN.test(dk) || !val || typeof val !== 'object') continue;
      const src = val as Record<string, unknown>;
      const entry: { departureTime?: string; note?: string } = {};
      const dep = str(src.departureTime, 5);
      const note = str(src.note, 160);
      if (HHMM_PATTERN.test(dep)) entry.departureTime = dep;
      if (note) entry.note = note;
      if (Object.keys(entry).length) daySettings[dk] = entry;
    }
  }

  const sourceDays =
    source.days && typeof source.days === 'object' && !Array.isArray(source.days)
      ? (source.days as Record<string, unknown>)
      : { day1: [] };
  const sourceLabels =
    source.dayLabels && typeof source.dayLabels === 'object' && !Array.isArray(source.dayLabels)
      ? (source.dayLabels as Record<string, unknown>)
      : {};

  const days: Record<string, TripCard[]> = {};
  const dayLabels: Record<string, string> = {};
  Object.keys(sourceDays)
    .filter((k) => DAY_KEY_PATTERN.test(k))
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)))
    .forEach((dk) => {
      const cards = Array.isArray(sourceDays[dk]) ? (sourceDays[dk] as Record<string, unknown>[]) : [];
      days[dk] = cards.map((card, i) => cleanCard(card, dk, i));
      dayLabels[dk] = str(sourceLabels[dk] || dk.toUpperCase(), 80);
    });

  if (!Object.keys(days).length) {
    days.day1 = [];
    dayLabels.day1 = 'DAY 1';
  }

  const rawTripId = str(source.tripId || fallbackId, 40)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const tripId = TRIP_ID_PATTERN.test(rawTripId) ? rawTripId : `trip-${Date.now().toString(36)}`;
  return {
    schemaVersion: SHIORI_SCHEMA_VERSION,
    tripId,
    title: str(source.title || '新しい旅行しおり', 120),
    subtitle: str(source.subtitle, 160),
    catchphrase: str(source.catchphrase, 200),
    startDate: str(source.startDate, 10),
    endDate: str(source.endDate, 10),
    archived: source.archived === true,
    theme,
    features,
    dayLabels,
    daySettings,
    days,
    weatherLocations:
      source.weatherLocations && typeof source.weatherLocations === 'object' && !Array.isArray(source.weatherLocations)
        ? (source.weatherLocations as Record<string, unknown>)
        : {},
    checklist: normalizeChecklistItems(source.checklist),
  };
}

function normalizeChecklistItems(raw: unknown): Trip['checklist'] {
  if (!Array.isArray(raw)) return [];
  const flat: Trip['checklist'] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      const category = str(obj.category || 'CHECKLIST', 40);
      for (const item of obj.items) {
        if (typeof item === 'string') {
          const label = str(item, 120);
          if (label) flat.push({ category, label, checked: false });
          continue;
        }
        if (item && typeof item === 'object') {
          const it = item as Record<string, unknown>;
          const label = str(it.name || it.label || it.text, 120);
          if (!label) continue;
          const id = str(it.id, 80);
          flat.push({
            ...(id ? { id } : {}),
            category,
            label,
            checked: it.checked === true,
          });
        }
      }
      continue;
    }
    const label = str(obj.label || obj.text || obj.name, 120);
    if (!label) continue;
    const id = str(obj.id, 80);
    const category = str(obj.category, 40);
    flat.push({
      ...(id ? { id } : {}),
      ...(category ? { category } : {}),
      label,
      checked: obj.checked === true,
    });
  }
  return flat;
}

export function cleanCandidate(source: unknown): Candidate | null {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const s = source as Record<string, unknown>;
  const title = str(s.title, 120);
  if (!title) return null;
  const rawId = str(s.id || s.candidateId, 80);
  const id = /^[a-z0-9][a-z0-9_-]{3,79}$/i.test(rawId)
    ? rawId
    : `cand-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
  const category = VALID_CATEGORIES.has(String(s.category)) ? (s.category as Candidate['category']) : 'sightseeing';
  const priority = VALID_PRIORITIES.has(String(s.priority)) ? (s.priority as Candidate['priority']) : 'normal';
  const status = VALID_STATUSES.has(String(s.status)) ? (s.status as Candidate['status']) : 'draft';
  const durationMinutes = int(s.durationMinutes, 1, 1440) ?? 60;
  const createdAt = str(s.createdAt, 40) || new Date().toISOString();
  const updatedAt = str(s.updatedAt, 40) || createdAt;
  const mapFields = resolveMapFields(s);

  const out: Candidate = {
    id,
    title,
    category,
    priority,
    durationMinutes,
    status,
    createdAt,
    updatedAt,
  };
  if (mapFields.mapQuery) out.mapQuery = mapFields.mapQuery;
  if (mapFields.mapUrl) out.mapUrl = mapFields.mapUrl;
  const official = cleanHttpsUrl(s.official);
  if (official) out.official = official;
  const officialLabel = str(s.officialLabel, 40);
  if (officialLabel) out.officialLabel = officialLabel;
  const tabelog = cleanHttpsUrl(s.tabelog);
  if (tabelog) out.tabelog = tabelog;
  const jalan = cleanHttpsUrl(s.jalan);
  if (jalan) out.jalan = jalan;
  const asoview = cleanHttpsUrl(s.asoview);
  if (asoview) out.asoview = asoview;
  const routeHint = str(s.routeHint, 160);
  if (routeHint) out.routeHint = routeHint;
  const waypoints = str(s.waypoints, 200);
  if (waypoints) out.waypoints = waypoints;
  const notes = str(s.notes, 2000);
  if (notes) out.notes = notes;
  if (status === 'assigned' || s.assignedCardId) {
    const ad = str(s.assignedDay, 20);
    const ac = str(s.assignedCardId, 80);
    if (ad) out.assignedDay = ad;
    if (ac) out.assignedCardId = ac;
  }
  if (s.placementUndo && typeof s.placementUndo === 'object' && !Array.isArray(s.placementUndo)) {
    out.placementUndo = deepClone(s.placementUndo) as Record<string, unknown>;
  }
  if (s.sourceSuggestion && typeof s.sourceSuggestion === 'object' && !Array.isArray(s.sourceSuggestion)) {
    const ss = s.sourceSuggestion as Record<string, unknown>;
    const roomId = str(ss.roomId, 160);
    const suggestionId = str(ss.suggestionId, 80);
    const adoptedAt = str(ss.adoptedAt, 40) || new Date().toISOString();
    if (roomId && suggestionId) {
      out.sourceSuggestion = { roomId, suggestionId, adoptedAt };
    }
  }
  return out;
}

export function blankPlanning(): Planning {
  return {
    schemaVersion: PLANNING_SCHEMA_VERSION,
    candidates: [],
    notes: '',
    lastSavedAt: new Date().toISOString(),
  };
}

export function cleanPlanning(raw: unknown): Planning {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (deepClone(raw) as Record<string, unknown>) : {};
  const seenIds = new Set<string>();
  const candidates = Array.isArray(source.candidates)
    ? source.candidates
        .map(cleanCandidate)
        .filter((c): c is Candidate => c !== null)
        .map((c) => {
          if (!seenIds.has(c.id)) {
            seenIds.add(c.id);
            return c;
          }
          const nextId = `cand-${crypto.randomUUID()}`;
          seenIds.add(nextId);
          return { ...c, id: nextId };
        })
    : [];
  return {
    schemaVersion: PLANNING_SCHEMA_VERSION,
    candidates,
    notes: str(source.notes, 5000),
    lastSavedAt: str(source.lastSavedAt, 40) || new Date().toISOString(),
  };
}

export function stripPlanningForPublication(trip: Trip): Trip {
  const clean = migrateTripToV2(trip) as Trip & Record<string, unknown>;
  delete clean.planning;
  delete clean.candidates;
  delete clean.planningJson;
  return clean;
}

export function validateTripDraft(trip: Trip, planning: Planning): string[] {
  const errors: string[] = [];
  if (!TRIP_ID_PATTERN.test(trip.tripId)) {
    errors.push('旅行ID（tripId）は半角英数字・ハイフン・アンダースコア3〜40文字にしてください。');
  }
  if (!trip.title.trim()) {
    errors.push('旅行タイトルは必須です。');
  }
  const seenCardIds = new Set<string>();
  for (const [dayKey, cards] of Object.entries(trip.days || {})) {
    if (!DAY_KEY_PATTERN.test(dayKey)) {
      errors.push(`日程キー「${dayKey}」の形式が不正です。`);
      continue;
    }
    cards.forEach((card, i) => {
      const label = `${dayKey} #${i + 1}`;
      if (card.cardId) {
        if (seenCardIds.has(card.cardId)) errors.push(`${label}: cardId「${card.cardId}」が重複しています。`);
        seenCardIds.add(card.cardId);
      }
      for (const k of ['official', 'tabelog', 'jalan', 'asoview'] as const) {
        const val = card[k];
        if (val && !isValidHttpsUrl(val)) {
          errors.push(`${label}: ${k} は有効な https:// URL で入力してください。`);
        }
      }
      if (card.mapUrl && !isGoogleMapsUrl(card.mapUrl)) {
        errors.push(`${label}: mapUrl は有効な Google Maps URL（https://）で入力してください。`);
      }
      if (card.mapQuery && /^[a-zA-Z][a-zA-Z0-9+.-]*:|^\/\//.test(card.mapQuery.trim())) {
        errors.push(`${label}: 地図検索クエリにはURLではなく施設名・住所を入力してください。`);
      }
      if (card.transit?.bookingUrl && !isValidHttpsUrl(card.transit.bookingUrl)) {
        errors.push(`${label}: 便予約URLは有効な https:// URL で入力してください。`);
      }
      if (card.reservation?.url && !isValidHttpsUrl(card.reservation.url)) {
        errors.push(`${label}: 予約URLは有効な https:// URL で入力してください。`);
      }
      if (card.image && !isValidHttpsUrl(card.image)) {
        errors.push(`${label}: 画像URLは有効な https:// URL で入力してください。`);
      }
      (card.links || []).forEach((lnk, li) => {
        if (lnk?.url && !isValidHttpsUrl(lnk.url)) {
          errors.push(`${label}: リンク#${li + 1}は有効な https:// URL で入力してください。`);
        }
      });
      if (card.time && card.time.length > 17) {
        errors.push(`${label}: 時刻は17文字以内（例: 09:30 - 11:00）にしてください。`);
      }
    });
  }
  const seenCandidateIds = new Set<string>();
  (planning.candidates || []).forEach((cand, ci) => {
    if (cand.id) {
      if (seenCandidateIds.has(cand.id)) {
        errors.push(`候補#${ci + 1}: 候補ID「${cand.id}」が重複しています。`);
      }
      seenCandidateIds.add(cand.id);
    }
    for (const k of ['official', 'tabelog', 'jalan', 'asoview'] as const) {
      const val = cand[k];
      if (val && !isValidHttpsUrl(val)) {
        errors.push(`候補#${ci + 1}: ${k} は有効な https:// URL で入力してください。`);
      }
    }
    if (cand.mapUrl && !isGoogleMapsUrl(cand.mapUrl)) {
      errors.push(`候補#${ci + 1}: mapUrl は有効な Google Maps URL（https://）で入力してください。`);
    }
    if (cand.mapQuery && /^[a-zA-Z][a-zA-Z0-9+.-]*:|^\/\//.test(cand.mapQuery.trim())) {
      errors.push(`候補#${ci + 1}: 地図検索クエリにはURLではなく施設名・住所を入力してください。`);
    }
  });
  try {
    const payloadJson = JSON.stringify(stripPlanningForPublication(trip));
    const planningJson = JSON.stringify(cleanPlanning(planning));
    if (utf8Bytes(payloadJson) > MAX_PAYLOAD_BYTES) {
      errors.push(`旅程データがサイズ上限（700KB）を超えています。`);
    }
    if (utf8Bytes(planningJson) > MAX_PLANNING_BYTES) {
      errors.push(`候補メモデータがサイズ上限（250KB）を超えています。`);
    }
    if (utf8Bytes(JSON.stringify({ payloadJson, planningJson })) > 900_000) {
      errors.push('下書き全体のデータサイズが上限（900,000バイト）を超えています。');
    }
  } catch {
    errors.push('下書きデータをJSONへ変換できません。');
  }
  return Array.from(new Set(errors));
}

export function createBlankTrip(options: {
  title: string;
  startDate: string;
  endDate: string;
  atmosphere: AtmosphereId;
  tripId?: string;
}): Trip {
  const datePart = options.startDate ? options.startDate.replace(/-/g, '') : new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6);
  const rawId = (options.tripId || `trip-${datePart}-${rand}`).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  const tripId = TRIP_ID_PATTERN.test(rawId) ? rawId : `trip-${datePart}-${rand}`;
  const atmosphereMeta = ATMOSPHERES[options.atmosphere] || ATMOSPHERES.classic;

  const days: Record<string, TripCard[]> = { day1: [] };
  const dayLabels: Record<string, string> = { day1: 'DAY 1' };
  if (options.startDate && options.endDate && options.endDate > options.startDate) {
    const start = new Date(`${options.startDate}T00:00:00`);
    const end = new Date(`${options.endDate}T00:00:00`);
    const diffDays = Math.min(7, Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1));
    for (let i = 1; i <= diffDays; i++) {
      days[`day${i}`] = [];
      dayLabels[`day${i}`] = `DAY ${i}`;
    }
  }

  return {
    schemaVersion: SHIORI_SCHEMA_VERSION,
    tripId,
    title: options.title.trim() || '新しい旅のしおり',
    subtitle: '',
    catchphrase: '',
    startDate: options.startDate,
    endDate: options.endDate || options.startDate,
    archived: false,
    theme: {
      mode: 'auto',
      accent: atmosphereMeta.accent,
      atmosphere: options.atmosphere,
    },
    features: { ...DEFAULT_FEATURES },
    dayLabels,
    daySettings: {},
    days,
    weatherLocations: {},
    checklist: [],
  };
}

export function createBlankCard(dayKey: string, index: number, overrides: Partial<TripCard> = {}): TripCard {
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return cleanCard(
    {
      time: overrides.time ?? '10:00 - 11:00',
      badge: overrides.badge ?? 'SPOT',
      title: overrides.title ?? '新しいスポット',
      desc: overrides.desc ?? '',
      ...overrides,
      cardId: overrides.cardId || `${dayKey}-${String(index + 1).padStart(2, '0')}-${unique}`,
    },
    dayKey,
    index
  );
}

export function buildTripExport(trip: Trip): Trip {
  const rawErrors = validateTripDraft(trip, blankPlanning());
  if (rawErrors.length) throw new Error(rawErrors.join('\n'));
  const cleaned = stripPlanningForPublication(trip);
  const errors = validateTripDraft(cleaned, blankPlanning());
  if (errors.length) throw new Error(errors.join('\n'));
  return cleaned;
}

export function buildAdminBackup(trip: Trip, planning: Planning) {
  return {
    format: 'shiori-admin-backup',
    version: 1,
    trip: buildTripExport(trip),
    planning: cleanPlanning(planning),
  };
}

export function parseTripImport(raw: unknown): { trip: Trip; planning: Planning | null; kind: 'participant' | 'admin-backup' } {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('JSONデータはオブジェクトである必要があります。');
  }
  const obj = data as Record<string, unknown>;
  if (obj.format === 'shiori-draft-recovery') {
    const tripId = str(obj.tripId, 40);
    const parsedTrip =
      typeof obj.payloadJson === 'string' && obj.payloadJson.trim() ? JSON.parse(obj.payloadJson) : {};
    const parsedPlanning =
      typeof obj.planningJson === 'string' && obj.planningJson.trim() ? JSON.parse(obj.planningJson) : {};
    return {
      trip: migrateTripToV2(parsedTrip, tripId),
      planning: cleanPlanning(parsedPlanning),
      kind: 'admin-backup',
    };
  }
  if (obj.format === 'shiori-admin-backup' && obj.trip) {
    return {
      trip: migrateTripToV2(obj.trip),
      planning: obj.planning ? cleanPlanning(obj.planning) : blankPlanning(),
      kind: 'admin-backup',
    };
  }
  if (obj.planning && typeof obj.planning === 'object') {
    const copy = deepClone(obj);
    const planning = cleanPlanning(copy.planning);
    delete copy.planning;
    return {
      trip: migrateTripToV2(copy),
      planning,
      kind: 'admin-backup',
    };
  }
  return {
    trip: migrateTripToV2(obj),
    planning: null,
    kind: 'participant',
  };
}
