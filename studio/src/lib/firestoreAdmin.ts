import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  blankPlanning,
  cleanPlanning,
  MAX_PAYLOAD_BYTES,
  MAX_PLANNING_BYTES,
  migrateTripToV2,
  stripPlanningForPublication,
  validateTripDraft,
} from './tripSchema';
import type {
  AdminRoleRecord,
  DistributionRecord,
  KnownMember,
  Planning,
  PublishHistoryEntry,
  Trip,
  TripRecord,
} from '../types/trip';

export const KNOWN_MEMBERS_DOC_ID = 'admin_known_members_v1';
const LOCAL_STORAGE_TRIPS_KEY = 'shiori_studio_local_trips_v1';
const VALID_MEMBER_UID = /^[A-Za-z0-9_-]{6,128}$/;

function utf8Bytes(str: string): number {
  return new TextEncoder().encode(str).length;
}

function formatVersionToken(data: Record<string, unknown> | null): string {
  if (!data) return '';
  if (typeof data.revision === 'string' && data.revision) return data.revision;
  const ts = data.updatedAt as { seconds?: number; nanoseconds?: number } | undefined;
  if (ts && typeof ts.seconds === 'number') {
    return `${ts.seconds}.${ts.nanoseconds || 0}`;
  }
  return '';
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const ts = value as { toDate?: () => Date; seconds?: number };
  if (typeof ts.toDate === 'function') return ts.toDate();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  return null;
}

export function randomToken(length = 12): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function randomAccessId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function formatAccessId(raw: string): string {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1-');
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function participantAppUrl(): string {
  const url = new URL('../', window.location.href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function participantJoinUrl(accessId: string): string {
  const normalized = String(accessId || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const url = new URL('../', window.location.href);
  url.search = '';
  url.hash = `join=${encodeURIComponent(normalized)}`;
  return url.toString();
}

function decodeCloudDraft(tripId: string, data: Record<string, unknown>, published: boolean): TripRecord {
  let tripRaw: unknown = {};
  let planningRaw: unknown = {};
  if (typeof data.payloadJson === 'string') {
    tripRaw = JSON.parse(data.payloadJson);
  } else if (data.payload && typeof data.payload === 'object') {
    tripRaw = data.payload;
  }
  if (typeof data.planningJson === 'string') {
    planningRaw = JSON.parse(data.planningJson);
  }
  const trip = migrateTripToV2(tripRaw, tripId);
  const planning = cleanPlanning(planningRaw);
  return {
    trip,
    planning,
    version: formatVersionToken(data),
    source: 'cloud',
    published,
    updatedAt: toDate(data.updatedAt),
    revision: typeof data.revision === 'string' ? data.revision : undefined,
  };
}

export function subscribeAdminTrips(
  onChange: (records: Map<string, TripRecord>) => void,
  onError: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'adminTrips'),
    (snap) => {
      const next = new Map<string, TripRecord>();
      snap.forEach((docSnap) => {
        try {
          const data = docSnap.data() as Record<string, unknown>;
          const record = decodeCloudDraft(docSnap.id, data, data.status === 'published');
          next.set(docSnap.id, record);
        } catch (err) {
          console.warn('Skipped malformed draft:', docSnap.id, err);
        }
      });
      onChange(next);
    },
    (err) => onError(err)
  );
}

export function subscribePublishedTrips(
  onChange: (publishedIds: Set<string>, publishedMap: Map<string, Trip>) => void,
  onError: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'publishedTrips'),
    (snap) => {
      const ids = new Set<string>();
      const trips = new Map<string, Trip>();
      snap.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        if (data.published === true) {
          ids.add(docSnap.id);
          if (typeof data.payloadJson === 'string') {
            try {
              trips.set(docSnap.id, migrateTripToV2(JSON.parse(data.payloadJson), docSnap.id));
            } catch {
              // ignore malformed payload
            }
          }
        }
      });
      onChange(ids, trips);
    },
    (err) => onError(err)
  );
}

export function subscribeDistributions(
  onChange: (items: DistributionRecord[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'adminDistributions'),
    (snap) => {
      const items: DistributionRecord[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            roomId: String(data.roomId || d.id),
            tripId: String(data.tripId || ''),
            label: String(data.label || 'メンバー共有'),
            ledgerToken: String(data.ledgerToken || ''),
            accessId: String(data.accessId || ''),
            grantId: String(data.grantId || ''),
            status: String(data.status || 'active'),
            capacity: Number(data.capacity || 10),
            sharedMembers:
              data.sharedMembers && typeof data.sharedMembers === 'object'
                ? (data.sharedMembers as DistributionRecord['sharedMembers'])
                : {},
            createdAt: (data.createdAt as { seconds?: number } | null) || null,
            createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
          };
        })
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      onChange(items);
    },
    (err) => onError(err)
  );
}

export async function loadKnownMembers(distributions: DistributionRecord[]): Promise<KnownMember[]> {
  const byUid = new Map<string, KnownMember>();
  const upsert = (uid: string, info: Partial<KnownMember>) => {
    const cleanUid = String(uid || '').trim();
    if (!VALID_MEMBER_UID.test(cleanUid)) return;
    const nickname = String(info.nickname || '').trim().slice(0, 40);
    if (!nickname || nickname === '名無し') return;
    const prev = byUid.get(cleanUid);
    const ts = Number(info.lastActiveMs) || 0;
    if (!prev || ts >= prev.lastActiveMs) {
      byUid.set(cleanUid, {
        uid: cleanUid,
        nickname,
        lastTripId: String(info.lastTripId || prev?.lastTripId || ''),
        lastLabel: String(info.lastLabel || prev?.lastLabel || ''),
        lastActiveMs: Math.max(ts, prev?.lastActiveMs || 0),
        isRecent: Boolean(info.isRecent || prev?.isRecent),
      });
    }
  };

  try {
    const snap = await getDoc(doc(db, 'accessGrants', KNOWN_MEMBERS_DOC_ID));
    if (snap.exists()) {
      const members = (snap.data()?.members || {}) as Record<string, Partial<KnownMember>>;
      Object.entries(members).forEach(([uid, m]) => upsert(uid, m));
    }
  } catch {
    // Non-fatal
  }

  for (const dist of distributions) {
    const shared = dist.sharedMembers || {};
    const distTs = (dist.createdAt?.seconds || 0) * 1000;
    Object.entries(shared).forEach(([uid, meta]) => {
      upsert(uid, {
        nickname: meta?.nickname,
        lastTripId: dist.tripId,
        lastLabel: dist.label,
        lastActiveMs: Date.parse(meta?.sharedAt || '') || distTs,
      });
    });
  }

  return Array.from(byUid.values()).sort(
    (a, b) => (b.lastActiveMs - a.lastActiveMs) || a.nickname.localeCompare(b.nickname, 'ja')
  );
}

export async function saveOrPublishTrip(params: {
  trip: Trip;
  planning: Planning;
  expectedVersion: string;
  alreadyPublished: boolean;
  publish: boolean;
  adminUid: string;
}): Promise<{ version: string; trip: Trip; planning: Planning }> {
  const { publish, adminUid, alreadyPublished, expectedVersion } = params;
  const cleanTrip = stripPlanningForPublication(params.trip);
  const cleanPlan = cleanPlanning(params.planning);
  const errors = validateTripDraft(cleanTrip, cleanPlan);
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }

  const payloadJson = JSON.stringify(cleanTrip);
  const planningJson = JSON.stringify(cleanPlan);
  if (utf8Bytes(payloadJson) > MAX_PAYLOAD_BYTES || utf8Bytes(planningJson) > MAX_PLANNING_BYTES) {
    throw new Error('データサイズ上限を超えています。');
  }

  const tripId = cleanTrip.tripId;
  const revision = crypto.randomUUID();
  const draftData = {
    tripId,
    title: cleanTrip.title,
    status: publish || alreadyPublished ? 'published' : 'draft',
    payloadJson,
    planningJson,
    revision,
    updatedAt: serverTimestamp(),
    updatedBy: adminUid,
  };

  const activeDists: DistributionRecord[] = [];
  if (publish) {
    const snap = await getDocs(collection(db, 'adminDistributions'));
    snap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (data.tripId === tripId && data.status === 'active' && data.grantId) {
        activeDists.push({
          id: d.id,
          roomId: String(data.roomId || d.id),
          tripId,
          label: String(data.label || ''),
          ledgerToken: String(data.ledgerToken || ''),
          accessId: String(data.accessId || ''),
          grantId: String(data.grantId),
          status: 'active',
          capacity: Number(data.capacity || 10),
        });
      }
    });
  }

  const draftRef = doc(db, 'adminTrips', tripId);
  await runTransaction(db, async (tx) => {
    const latest = await tx.get(draftRef);
    if (latest.exists() && expectedVersion) {
      const actualVersion = formatVersionToken(latest.data() as Record<string, unknown>);
      if (actualVersion && actualVersion !== expectedVersion) {
        throw new Error('別のタブまたは管理者が先に更新しました。再読み込みしてから保存してください。');
      }
    }

    if (publish) {
      const seenGrants = new Set<string>();
      for (const dist of activeDists) {
        const distSnap = await tx.get(doc(db, 'adminDistributions', dist.id));
        const actual = distSnap.exists() ? (distSnap.data() as Record<string, unknown>) : null;
        if (!actual || actual.tripId !== tripId || actual.status !== 'active' || actual.grantId !== dist.grantId) {
          throw new Error('公開対象の共有ルームが変更されました。もう一度お試しください。');
        }
        if (seenGrants.has(dist.grantId)) continue;
        seenGrants.add(dist.grantId);
        tx.set(
          doc(db, 'accessGrants', dist.grantId),
          {
            title: cleanTrip.title,
            payloadJson,
            publishedRevision: revision,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      tx.set(doc(collection(db, 'tripHistories', tripId, 'versions')), {
        tripId,
        title: cleanTrip.title,
        payloadJson,
        schemaVersion: 2,
        revision,
        publishedAt: serverTimestamp(),
        publishedBy: adminUid,
      });

      tx.set(doc(db, 'publishedTrips', tripId), {
        tripId,
        title: cleanTrip.title,
        published: true,
        payloadJson,
        revision,
        publishedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
    }

    tx.set(draftRef, draftData, { merge: true });
  });

  return { version: revision, trip: cleanTrip, planning: cleanPlan };
}

export async function createDistributionRoom(params: {
  trip: Trip;
  label: string;
  capacity: number;
  adminUid: string;
  selectedMembers?: KnownMember[];
}): Promise<DistributionRecord> {
  const { trip, adminUid } = params;
  const label = params.label.trim() || 'メンバー共有';
  const capacity = Math.min(50, Math.max(1, Math.round(params.capacity || 10)));
  const ledgerToken = randomToken();
  const roomId = `${trip.tripId}_${ledgerToken}`;
  const payloadJson = JSON.stringify(stripPlanningForPublication(trip));

  let accessId = '';
  let grantId = '';
  for (let i = 0; i < 4; i++) {
    accessId = randomAccessId();
    grantId = await sha256Hex(accessId);
    const existing = await getDoc(doc(db, 'accessGrants', grantId));
    if (!existing.exists()) break;
    accessId = '';
  }
  if (!accessId) throw new Error('共有アクセスIDの生成に失敗しました。');

  const batch = writeBatch(db);
  batch.set(doc(db, 'rooms', roomId), {
    schemaVersion: 2,
    tripId: trip.tripId,
    label,
    status: 'active',
    capacity,
    members: {},
    accessIdHash: grantId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: adminUid,
  });
  batch.set(doc(db, 'adminDistributions', roomId), {
    roomId,
    tripId: trip.tripId,
    label,
    ledgerToken,
    accessId,
    grantId,
    status: 'active',
    capacity,
    createdAt: serverTimestamp(),
    createdBy: adminUid,
  });
  batch.set(doc(db, 'accessGrants', grantId), {
    tripId: trip.tripId,
    roomId,
    ledgerToken,
    status: 'active',
    title: trip.title,
    payloadJson,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: adminUid,
  });
  await batch.commit();

  const dist: DistributionRecord = {
    id: roomId,
    roomId,
    tripId: trip.tripId,
    label,
    ledgerToken,
    accessId,
    grantId,
    status: 'active',
    capacity,
    sharedMembers: {},
  };

  if (params.selectedMembers?.length) {
    await pushDistributionToMembers({
      distribution: dist,
      members: params.selectedMembers,
      adminUid,
    });
  }
  return dist;
}

export async function pushDistributionToMembers(params: {
  distribution: DistributionRecord;
  members: KnownMember[];
  adminUid: string;
}): Promise<number> {
  const { distribution, adminUid } = params;
  const targets: Array<{ uid: string; nickname: string; inboxId: string }> = [];
  const seen = new Set<string>();
  for (const m of params.members) {
    if (!VALID_MEMBER_UID.test(m.uid) || seen.has(m.uid)) continue;
    seen.add(m.uid);
    const inboxId = await sha256Hex(`shiori-member-inbox-v1:${m.uid}`);
    targets.push({ uid: m.uid, nickname: m.nickname.slice(0, 40) || '参加者', inboxId });
  }
  if (!targets.length) throw new Error('配信するメンバーを1名以上選択してください。');

  const nowIso = new Date().toISOString();
  const roomRef = doc(db, 'rooms', distribution.roomId);
  const distRef = doc(db, 'adminDistributions', distribution.id);
  const inboxRefs = targets.map((t) => doc(db, 'accessGrants', t.inboxId));

  await runTransaction(db, async (tx) => {
    const [roomSnap, distSnap, ...inboxSnaps] = await Promise.all([
      tx.get(roomRef),
      tx.get(distRef),
      ...inboxRefs.map((r) => tx.get(r)),
    ]);
    if (!roomSnap.exists() || !distSnap.exists()) {
      throw new Error('共有ルームが見つかりません。');
    }
    const roomData = roomSnap.data() || {};
    const distData = distSnap.data() || {};
    if (roomData.status !== 'active' || distData.status !== 'active') {
      throw new Error('有効な共有ルームのみ配信できます。');
    }
    const tripId = String(distData.tripId || distribution.tripId);
    const ledgerToken = String(distData.ledgerToken || distribution.ledgerToken);
    const accessId = String(distData.accessId || distribution.accessId);
    const grantId = String(distData.grantId || distribution.grantId);

    const roomMembers = { ...(roomData.members || {}) } as Record<string, boolean>;
    const sharedMembers = { ...(distData.sharedMembers || {}) } as Record<string, { nickname: string; sharedAt: string }>;
    targets.forEach((t) => {
      roomMembers[t.uid] = true;
      sharedMembers[t.uid] = { nickname: t.nickname, sharedAt: nowIso };
    });

    const totalDevices = Object.keys(roomMembers).length;
    const nextCap = Math.min(50, Math.max(Number(roomData.capacity || 2), totalDevices));
    tx.update(roomRef, { members: roomMembers, capacity: nextCap, updatedAt: serverTimestamp() });
    tx.update(distRef, { sharedMembers, capacity: nextCap, updatedAt: serverTimestamp() });

    targets.forEach((t, idx) => {
      const prev = inboxSnaps[idx].exists() ? (inboxSnaps[idx].data() || {}) : {};
      const prevItems = (prev.items && typeof prev.items === 'object' ? prev.items : {}) as Record<string, unknown>;
      tx.set(inboxRefs[idx], {
        kind: 'participantInbox',
        targetUid: t.uid,
        status: 'active',
        items: {
          ...prevItems,
          [distribution.roomId]: {
            tripId,
            roomId: distribution.roomId,
            ledgerToken,
            accessId,
            grantId,
            label: String(distData.label || distribution.label || '').slice(0, 40),
            sharedAt: nowIso,
          },
        },
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
    });
  });

  return targets.length;
}

export async function loadPublishHistory(tripId: string): Promise<PublishHistoryEntry[]> {
  const q = query(
    collection(db, 'tripHistories', tripId, 'versions'),
    orderBy('publishedAt', 'desc'),
    limit(12)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: d.id,
      tripId: String(data.tripId || tripId),
      title: String(data.title || tripId),
      payloadJson: String(data.payloadJson || '{}'),
      revision: typeof data.revision === 'string' ? data.revision : undefined,
      publishedAt: toDate(data.publishedAt),
      publishedBy: typeof data.publishedBy === 'string' ? data.publishedBy : undefined,
    };
  });
}

export async function loadAdminRoles(): Promise<AdminRoleRecord[]> {
  const snap = await getDocs(collection(db, 'admins'));
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      uid: d.id,
      active: data.active === true,
      role: data.role === 'owner' ? 'owner' : 'editor',
      name: String(data.name || ''),
      updatedAt: toDate(data.updatedAt),
    };
  });
}

export async function saveAdminRole(role: {
  uid: string;
  name: string;
  role: 'owner' | 'editor';
  active: boolean;
}): Promise<void> {
  const cleanUid = role.uid.trim();
  if (!cleanUid) throw new Error('UIDを入力してください。');
  await setDoc(
    doc(db, 'admins', cleanUid),
    {
      name: role.name.trim() || 'Admin',
      role: role.role,
      active: role.active,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

// Local / Offline mode storage
export function saveLocalTripsMap(map: Map<string, TripRecord>): void {
  try {
    const arr = Array.from(map.values()).map((r) => ({
      trip: stripPlanningForPublication(r.trip),
      planning: cleanPlanning(r.planning),
      version: r.version,
      published: r.published,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : new Date().toISOString(),
    }));
    localStorage.setItem(LOCAL_STORAGE_TRIPS_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalTripsMap(): Map<string, TripRecord> {
  const result = new Map<string, TripRecord>();
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_TRIPS_KEY);
    if (!raw) return result;
    const arr = JSON.parse(raw) as Array<{
      trip: unknown;
      planning: unknown;
      version?: string;
      published?: boolean;
      updatedAt?: string;
    }>;
    for (const item of arr) {
      const trip = migrateTripToV2(item.trip);
      const planning = cleanPlanning(item.planning);
      result.set(trip.tripId, {
        trip,
        planning,
        version: item.version || 'local',
        source: 'local',
        published: Boolean(item.published),
        updatedAt: item.updatedAt ? new Date(item.updatedAt) : null,
      });
    }
  } catch {
    // Ignore malformed cache
  }
  return result;
}

export async function loadBundledSampleTrips(): Promise<Map<string, TripRecord>> {
  const existing = loadLocalTripsMap();
  if (existing.size > 0) return existing;

  const sampleFiles = ['20261219.json', '20261130.json', '20261107.json'];
  const map = new Map<string, TripRecord>();
  await Promise.all(
    sampleFiles.map(async (file) => {
      try {
        const res = await fetch(`../${file}`);
        if (!res.ok) return;
        const json = await res.json();
        const trip = migrateTripToV2(json, file.replace(/\.json$/, ''));
        map.set(trip.tripId, {
          trip,
          planning: blankPlanning(),
          version: 'sample',
          source: 'local',
          published: false,
          updatedAt: new Date(),
        });
      } catch {
        // Ignore missing sample files
      }
    })
  );
  if (map.size > 0) {
    saveLocalTripsMap(map);
  }
  return map;
}
