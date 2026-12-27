export type AtmosphereId = 'classic' | 'ocean' | 'autumn' | 'islands' | 'night';

export interface AtmosphereMeta {
  id: AtmosphereId;
  label: string;
  en: string;
  accent: string;
  pinColor: string;
  routeColor: string;
  coverGradient: string;
  coverInk: string;
  coverSubInk: string;
  coverBadgeBg: string;
  softBorder: string;
  tintBg: string;
  badgeText: string;
}

export const ATMOSPHERES: Record<AtmosphereId, AtmosphereMeta> = {
  classic: {
    id: 'classic',
    label: 'ミント',
    en: 'Mint',
    accent: '#58a888',
    pinColor: '#4fa080',
    routeColor: '#67b596',
    coverGradient: 'linear-gradient(135deg, #dff5e6 0%, #c4ecd4 52%, #edf8ef 100%)',
    coverInk: '#214d3d',
    coverSubInk: '#3d6e5c',
    coverBadgeBg: 'rgba(255, 255, 255, 0.72)',
    softBorder: '#b7e4cc',
    tintBg: 'rgba(88, 168, 136, 0.11)',
    badgeText: 'ミントセージ',
  },
  ocean: {
    id: 'ocean',
    label: 'スカイ',
    en: 'Sky',
    accent: '#56a3dc',
    pinColor: '#4c99d4',
    routeColor: '#6bb1e6',
    coverGradient: 'linear-gradient(135deg, #dceeff 0%, #c1e4ff 52%, #ebf6ff 100%)',
    coverInk: '#1e4b6e',
    coverSubInk: '#3d6b8e',
    coverBadgeBg: 'rgba(255, 255, 255, 0.74)',
    softBorder: '#bae0fc',
    tintBg: 'rgba(86, 163, 220, 0.11)',
    badgeText: 'パステルスカイ',
  },
  autumn: {
    id: 'autumn',
    label: 'ピーチ',
    en: 'Peach',
    accent: '#e48b63',
    pinColor: '#dc7f56',
    routeColor: '#ec9c78',
    coverGradient: 'linear-gradient(135deg, #ffead9 0%, #ffd8c2 52%, #fde7ef 100%)',
    coverInk: '#6e3824',
    coverSubInk: '#8f553f',
    coverBadgeBg: 'rgba(255, 255, 255, 0.72)',
    softBorder: '#fbd1bc',
    tintBg: 'rgba(228, 139, 99, 0.12)',
    badgeText: 'ピーチアプリコット',
  },
  islands: {
    id: 'islands',
    label: 'アクア',
    en: 'Aqua',
    accent: '#49b0ab',
    pinColor: '#3ea49f',
    routeColor: '#62c0bb',
    coverGradient: 'linear-gradient(135deg, #d7f7f2 0%, #c2eef4 52%, #e6ecff 100%)',
    coverInk: '#1e5257',
    coverSubInk: '#3d7075',
    coverBadgeBg: 'rgba(255, 255, 255, 0.74)',
    softBorder: '#b5e8e4',
    tintBg: 'rgba(73, 176, 171, 0.11)',
    badgeText: 'アクアラベンダー',
  },
  night: {
    id: 'night',
    label: 'ライラック',
    en: 'Lilac',
    accent: '#8c7ae0',
    pinColor: '#816fd9',
    routeColor: '#9c8ce8',
    coverGradient: 'linear-gradient(135deg, #ece6ff 0%, #dfd4ff 52%, #fce7f4 100%)',
    coverInk: '#3f326b',
    coverSubInk: '#60528c',
    coverBadgeBg: 'rgba(255, 255, 255, 0.74)',
    softBorder: '#d7cbfb',
    tintBg: 'rgba(140, 122, 224, 0.11)',
    badgeText: 'ラベンダーライラック',
  },
};

export const ATMOSPHERE_LIST: AtmosphereMeta[] = [
  ATMOSPHERES.classic,
  ATMOSPHERES.ocean,
  ATMOSPHERES.autumn,
  ATMOSPHERES.islands,
  ATMOSPHERES.night,
];

export interface TripTheme {
  mode: 'auto' | 'dark' | 'light';
  accent: string;
  atmosphere?: AtmosphereId;
  [key: string]: unknown;
}

export interface TripFeatures {
  nowMode: boolean;
  expenses: boolean;
  notifications: boolean;
  [key: string]: boolean;
}

export type ReservationStatus = 'none' | 'required' | 'booked';

export interface CardReservation {
  status?: ReservationStatus;
  number?: string;
  name?: string;
  phone?: string;
  deadline?: string;
  url?: string;
  note?: string;
}

export interface CardConstraints {
  opensAt?: string;
  closesAt?: string;
  reservationAt?: string;
  lastEntryAt?: string;
  departureBy?: string;
  arrivalBufferMinutes?: number;
}

export interface CardLink {
  label: string;
  url: string;
  kind?: 'route';
  androidUrl?: string;
  iosUrl?: string;
  icon?: string;
}

export type TransitMode = 'TRAIN' | 'AIRPLANE' | 'BUS' | 'FERRY' | 'DRIVE' | 'WALK';

export interface TransitRouteStep {
  mode: TransitMode;
  fromName?: string;
  toName?: string;
  fromLat?: number;
  fromLng?: number;
  toLat?: number;
  toLng?: number;
  lineName?: string;
}

export interface CardTransit {
  mode: TransitMode;
  serviceName?: string;
  carrier?: string;
  departure?: string;
  arrival?: string;
  departureTime?: string;
  arrivalTime?: string;
  gate?: string;
  arrivalGate?: string;
  seat?: string;
  bookingRef?: string;
  bookingUrl?: string;
  bookingStatus?: ReservationStatus;
  note?: string;
  routeSteps?: TransitRouteStep[];
}

export interface TransitModeMeta {
  mode: TransitMode;
  label: string;
  enBadge: string;
  servicePlaceholder: string;
  carrierPlaceholder: string;
  departurePlaceholder: string;
  arrivalPlaceholder: string;
  gateLabel: string;
  gatePlaceholder: string;
  arrivalGateLabel: string;
  arrivalGatePlaceholder: string;
  seatLabel: string;
  seatPlaceholder: string;
  cardClass: string;
  badgeClass: string;
  iconClass: string;
  accentHex: string;
  chipClass: string;
}

export const TRANSIT_MODE_META: Record<TransitMode, TransitModeMeta> = {
  TRAIN: {
    mode: 'TRAIN',
    label: '電車',
    enBadge: 'TRAIN',
    servicePlaceholder: '例: のぞみ 15号 / 東海道線',
    carrierPlaceholder: '例: JR東海 / 東急電鉄',
    departurePlaceholder: '例: 東京駅',
    arrivalPlaceholder: '例: 横浜駅',
    gateLabel: 'ホーム / 番線',
    gatePlaceholder: '例: 16番線ホーム',
    arrivalGateLabel: '到着ホーム / 出口',
    arrivalGatePlaceholder: '例: 中央北口',
    seatLabel: '号車・座席',
    seatPlaceholder: '例: 7号車 12A',
    cardClass: 'border-emerald-200/90 bg-emerald-50/85',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    iconClass: 'text-emerald-600',
    accentHex: '#10b981',
    chipClass: 'bg-emerald-50 text-emerald-700 ring-emerald-200/90 hover:bg-emerald-100/80',
  },
  AIRPLANE: {
    mode: 'AIRPLANE',
    label: '飛行機',
    enBadge: 'AIRPLANE',
    servicePlaceholder: '例: JAL 503便 / NH 55便',
    carrierPlaceholder: '例: JAL / ANA',
    departurePlaceholder: '例: 羽田空港 (HND)',
    arrivalPlaceholder: '例: 函館空港 (HKD)',
    gateLabel: '出発ターミナル / ゲート',
    gatePlaceholder: '例: 第1ターミナル 14番',
    arrivalGateLabel: '到着ターミナル / 出口',
    arrivalGatePlaceholder: '例: 国内線ターミナル 1F到着',
    seatLabel: '座席',
    seatPlaceholder: '例: 22A（窓側）',
    cardClass: 'border-sky-200/90 bg-sky-50/85',
    badgeClass: 'bg-sky-100 text-sky-800',
    iconClass: 'text-sky-600',
    accentHex: '#0ea5e9',
    chipClass: 'bg-sky-50 text-sky-700 ring-sky-200/90 hover:bg-sky-100/80',
  },
  BUS: {
    mode: 'BUS',
    label: 'バス',
    enBadge: 'BUS',
    servicePlaceholder: '例: 函館空港シャトル / 高速バス3便',
    carrierPlaceholder: '例: 函館帝産バス',
    departurePlaceholder: '例: 函館空港 3番のりば',
    arrivalPlaceholder: '例: 函館駅前',
    gateLabel: 'のりば / プラットフォーム',
    gatePlaceholder: '例: 3番のりば',
    arrivalGateLabel: '降車バス停',
    arrivalGatePlaceholder: '例: 函館駅前 1番おりば',
    seatLabel: '座席',
    seatPlaceholder: '例: 4C / 自由席',
    cardClass: 'border-amber-200/90 bg-amber-50/85',
    badgeClass: 'bg-amber-100 text-amber-800',
    iconClass: 'text-amber-600',
    accentHex: '#f59e0b',
    chipClass: 'bg-amber-50 text-amber-800 ring-amber-200/90 hover:bg-amber-100/80',
  },
  FERRY: {
    mode: 'FERRY',
    label: '船・フェリー',
    enBadge: 'FERRY',
    servicePlaceholder: '例: さるびあ丸 / 夜間クルーズ',
    carrierPlaceholder: '例: 東海汽船',
    departurePlaceholder: '例: 横浜大さん橋',
    arrivalPlaceholder: '例: 竹芝客船ターミナル',
    gateLabel: 'ターミナル / 桟橋',
    gatePlaceholder: '例: A岸壁 / 1番桟橋',
    arrivalGateLabel: '到着ターミナル / 桟橋',
    arrivalGatePlaceholder: '例: 竹芝桟橋 1F',
    seatLabel: '船室 / 席',
    seatPlaceholder: '例: 特2等 / 甲板',
    cardClass: 'border-cyan-200/90 bg-cyan-50/85',
    badgeClass: 'bg-cyan-100 text-cyan-800',
    iconClass: 'text-cyan-600',
    accentHex: '#06b6d4',
    chipClass: 'bg-cyan-50 text-cyan-700 ring-cyan-200/90 hover:bg-cyan-100/80',
  },
  DRIVE: {
    mode: 'DRIVE',
    label: '車',
    enBadge: 'DRIVE',
    servicePlaceholder: '例: 首都高湾岸線経由',
    carrierPlaceholder: '例: トヨタレンタカー / 自家用車',
    departurePlaceholder: '例: 横浜駅西口',
    arrivalPlaceholder: '例: 赤レンガ倉庫駐車場',
    gateLabel: '駐車場 / IC',
    gatePlaceholder: '例: みなとみらい出口',
    arrivalGateLabel: '到着駐車場 / 出口',
    arrivalGatePlaceholder: '例: 第1駐車場',
    seatLabel: '車両 / 同乗',
    seatPlaceholder: '例: 1号車（6名）',
    cardClass: 'border-indigo-200/90 bg-indigo-50/85',
    badgeClass: 'bg-indigo-100 text-indigo-800',
    iconClass: 'text-indigo-600',
    accentHex: '#6366f1',
    chipClass: 'bg-indigo-50 text-indigo-700 ring-indigo-200/90 hover:bg-indigo-100/80',
  },
  WALK: {
    mode: 'WALK',
    label: '徒歩',
    enBadge: 'WALK',
    servicePlaceholder: '例: 象の鼻パーク沿い',
    carrierPlaceholder: '例: 徒歩移動',
    departurePlaceholder: '例: 横浜赤レンガ倉庫',
    arrivalPlaceholder: '例: 横浜大さん橋',
    gateLabel: '出口 / 目印',
    gatePlaceholder: '例: 海沿い遊歩道',
    arrivalGateLabel: '到着目印',
    arrivalGatePlaceholder: '例: 正面エントランス',
    seatLabel: '備考',
    seatPlaceholder: '例: 景観ルート',
    cardClass: 'border-slate-200/90 bg-slate-50/90',
    badgeClass: 'bg-slate-200/80 text-slate-700',
    iconClass: 'text-slate-600',
    accentHex: '#64748b',
    chipClass: 'bg-slate-100 text-slate-700 ring-slate-200 hover:bg-slate-200/70',
  },
};

export const TRANSIT_MODE_LIST: TransitModeMeta[] = [
  TRANSIT_MODE_META.TRAIN,
  TRANSIT_MODE_META.AIRPLANE,
  TRANSIT_MODE_META.BUS,
  TRANSIT_MODE_META.FERRY,
  TRANSIT_MODE_META.DRIVE,
  TRANSIT_MODE_META.WALK,
];

export interface TripCard {
  cardId: string;
  time?: string;
  badge?: string;
  title?: string;
  desc?: string;
  mapQuery?: string;
  mapUrl?: string;
  routeHint?: string;
  waypoints?: string;
  official?: string;
  officialLabel?: string;
  tabelog?: string;
  jalan?: string;
  asoview?: string;
  image?: string;
  links?: CardLink[];
  expenseShortcut?: boolean;
  travelMinutesFromPrevious?: number;
  notifyBeforeMinutes?: number[];
  reservation?: CardReservation;
  constraints?: CardConstraints;
  transit?: CardTransit;
  timeLocked?: boolean;
}

export interface DaySetting {
  departureTime?: string;
  note?: string;
}

export interface ChecklistItem {
  id?: string;
  label?: string;
  text?: string;
  category?: string;
  checked?: boolean;
  required?: boolean;
  [key: string]: unknown;
}

export interface Trip {
  schemaVersion: 2;
  tripId: string;
  title: string;
  subtitle: string;
  catchphrase: string;
  startDate: string;
  endDate: string;
  archived: boolean;
  theme: TripTheme;
  features: TripFeatures;
  dayLabels: Record<string, string>;
  daySettings: Record<string, DaySetting>;
  days: Record<string, TripCard[]>;
  weatherLocations: Record<string, unknown>;
  checklist: ChecklistItem[];
}

export type CandidateCategory = 'gourmet' | 'sightseeing' | 'hotel' | 'transport' | 'other';
export type CandidatePriority = 'high' | 'normal' | 'low';

export interface Candidate {
  id: string;
  title: string;
  category: CandidateCategory;
  priority: CandidatePriority;
  durationMinutes: number;
  status: 'draft' | 'assigned';
  createdAt: string;
  updatedAt: string;
  mapQuery?: string;
  mapUrl?: string;
  official?: string;
  officialLabel?: string;
  tabelog?: string;
  jalan?: string;
  asoview?: string;
  routeHint?: string;
  waypoints?: string;
  notes?: string;
  assignedDay?: string;
  assignedCardId?: string;
  placementUndo?: Record<string, unknown>;
  sourceSuggestion?: {
    roomId: string;
    suggestionId: string;
    adoptedAt: string;
  };
}

export interface Planning {
  schemaVersion: 3;
  candidates: Candidate[];
  notes: string;
  lastSavedAt: string;
}

export interface TripRecord {
  trip: Trip;
  planning: Planning;
  version: string;
  source: 'cloud' | 'local';
  published: boolean;
  updatedAt: Date | null;
  revision?: string;
}

export interface DistributionRecord {
  id: string;
  roomId: string;
  tripId: string;
  label: string;
  ledgerToken: string;
  accessId: string;
  passcode?: string;
  grantId: string;
  status: string;
  capacity: number;
  sharedMembers?: Record<string, { nickname?: string; sharedAt?: string }>;
  sharedEmails?: Record<string, { nickname?: string; sharedAt?: string }>;
  createdAt?: { seconds?: number } | null;
  createdBy?: string;
  participantCount?: number;
}

export interface KnownMember {
  uid: string;
  nickname: string;
  lastTripId: string;
  lastLabel: string;
  lastActiveMs: number;
  isRecent?: boolean;
}

export interface PublishHistoryEntry {
  id: string;
  tripId: string;
  title: string;
  payloadJson: string;
  revision?: string;
  publishedAt: Date | null;
  publishedBy?: string;
}

export interface AdminRoleRecord {
  uid: string;
  active: boolean;
  role: 'owner' | 'editor';
  name: string;
  email?: string;
  updatedAt?: Date | null;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  displayName?: string;
  source: 'url' | 'seed' | 'cache' | 'gsi' | 'nominatim' | 'manual' | 'google';
}

export interface MapBoundsRect {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface MapViewport {
  center: { lat: number; lng: number };
  bounds?: MapBoundsRect;
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  source: 'gsi' | 'nominatim' | 'seed' | 'google';
  distanceKm?: number;
  placeId?: string;
  coordsPending?: boolean;
}

export interface AdminStudioPrefs {
  googleMapsApiKey?: string;
  mapStyle?: 'pale' | 'roadmap' | 'hybrid';
  updatedAt?: string;
}

export interface GoogleContact {
  email: string;
  nickname: string;
  source?: 'saved' | 'history' | 'group' | 'admin' | 'member';
}

export interface MemberGroupMember {
  email: string;
  nickname: string;
}

export interface MemberGroup {
  id: string;
  name: string;
  members: MemberGroupMember[];
}

export interface PendingAdminInvite {
  emailHash: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
  status: 'pending' | 'accepted';
  invitedAt: Date | null;
  invitedBy?: string;
}

export interface RoomSuggestion {
  id: string;
  roomId: string;
  roomLabel: string;
  title: string;
  comment?: string;
  mapQuery?: string;
  mapUrl?: string;
  creatorUid: string;
  creatorName: string;
  status: 'open' | 'adopted' | 'declined' | 'withdrawn';
  likesCount: number;
  createdAt?: string;
}

export interface AdminSession {
  mode: 'cloud' | 'local';
  uid: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
  studioPrefs?: AdminStudioPrefs | null;
}

export function resolveAtmosphere(theme?: Partial<TripTheme>): AtmosphereMeta {
  const id = theme?.atmosphere;
  if (id && id in ATMOSPHERES) {
    return ATMOSPHERES[id];
  }
  return ATMOSPHERES.classic;
}
