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
  source: 'gsi' | 'nominatim' | 'seed';
  distanceKm?: number;
  placeId?: string;
}

export interface AdminStudioPrefs {
  googleMapsApiKey?: string;
  mapStyle?: 'pale' | 'roadmap' | 'hybrid';
  updatedAt?: string;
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
