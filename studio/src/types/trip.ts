export type AtmosphereId = 'classic' | 'ocean' | 'autumn' | 'islands' | 'night';

export interface AtmosphereMeta {
  id: AtmosphereId;
  label: string;
  en: string;
  accent: string;
  pinColor: string;
  routeColor: string;
  coverGradient: string;
  tintBg: string;
  badgeText: string;
}

export const ATMOSPHERES: Record<AtmosphereId, AtmosphereMeta> = {
  classic: {
    id: 'classic',
    label: 'クラシック',
    en: 'Classic',
    accent: '#235347',
    pinColor: '#1e4d42',
    routeColor: '#235347',
    coverGradient: 'linear-gradient(135deg, #1b433a 0%, #2f6c5e 52%, #5f9483 100%)',
    tintBg: 'rgba(35, 83, 71, 0.08)',
    badgeText: 'フォレストグリーン',
  },
  ocean: {
    id: 'ocean',
    label: 'オーシャン',
    en: 'Ocean',
    accent: '#0284c7',
    pinColor: '#0369a1',
    routeColor: '#0284c7',
    coverGradient: 'linear-gradient(135deg, #0b3c5d 0%, #0284c7 55%, #38bdf8 100%)',
    tintBg: 'rgba(2, 132, 199, 0.08)',
    badgeText: 'マリンブルー',
  },
  autumn: {
    id: 'autumn',
    label: 'オータム',
    en: 'Autumn',
    accent: '#c2410c',
    pinColor: '#b45309',
    routeColor: '#c2410c',
    coverGradient: 'linear-gradient(135deg, #7c2d12 0%, #c2410c 52%, #f59e0b 100%)',
    tintBg: 'rgba(194, 65, 12, 0.09)',
    badgeText: 'アンバー紅葉',
  },
  islands: {
    id: 'islands',
    label: 'アイランド',
    en: 'Islands',
    accent: '#0d9488',
    pinColor: '#0f766e',
    routeColor: '#0d9488',
    coverGradient: 'linear-gradient(135deg, #115e59 0%, #0d9488 52%, #34d399 100%)',
    tintBg: 'rgba(13, 148, 136, 0.09)',
    badgeText: 'ターコイズラグーン',
  },
  night: {
    id: 'night',
    label: 'ナイト',
    en: 'Night',
    accent: '#4f46e5',
    pinColor: '#4338ca',
    routeColor: '#4f46e5',
    coverGradient: 'linear-gradient(135deg, #1e1b4b 0%, #3730a3 55%, #6366f1 100%)',
    tintBg: 'rgba(79, 70, 229, 0.09)',
    badgeText: 'トワイライトインディゴ',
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

export interface CardReservation {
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
  grantId: string;
  status: string;
  capacity: number;
  sharedMembers?: Record<string, { nickname?: string; sharedAt?: string }>;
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
  updatedAt?: Date | null;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  displayName?: string;
  source: 'url' | 'seed' | 'cache' | 'gsi' | 'nominatim' | 'manual' | 'google';
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  source: 'gsi' | 'nominatim' | 'seed';
}

export interface AdminSession {
  mode: 'cloud' | 'local';
  uid: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
}

export function resolveAtmosphere(theme?: Partial<TripTheme>): AtmosphereMeta {
  const id = theme?.atmosphere;
  if (id && id in ATMOSPHERES) {
    return ATMOSPHERES[id];
  }
  return ATMOSPHERES.classic;
}
