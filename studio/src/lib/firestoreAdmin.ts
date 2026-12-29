import {
  collection,
  deleteField,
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
  AdminStudioPrefs,
  DistributionRecord,
  GoogleContact,
  KnownMember,
  MemberGroup,
  PendingAdminInvite,
  Planning,
  PublishHistoryEntry,
  RoomSuggestion,
  Trip,
  TripRecord,
} from '../types/trip';

export const KNOWN_MEMBERS_DOC_ID = 'admin_known_members_v1';
export const MEMBER_GROUPS_DOC_ID = 'admin_member_groups_v1';
export const CONTACTS_GROUP_ID = '__shiori_contacts_v1__';
export const PENDING_INVITES_DOC_ID = 'admin_pending_invites_v1';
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
  if (typeof data.updatedAt === 'string' && data.updatedAt.trim()) {
    return data.updatedAt.trim();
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

export function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const clean = normalizeEmail(email);
  return clean.length >= 5 && clean.length <= 160 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(clean);
}

// Exact 43-char base64url token matching SHIORI_app/src/admin-ui.js & src/firebase-sync.js validator
export function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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

export function normalizePasscode(raw: string): string {
  return String(raw || '').trim().replace(/\s+/g, '').replace(/:/g, '').slice(0, 16);
}

export function isValidPasscode(raw: string): boolean {
  const clean = normalizePasscode(raw);
  return clean.length >= 4 && clean.length <= 16;
}

export function generateRandomPasscode(length = 4): string {
  const len = Math.min(16, Math.max(4, Math.round(length || 4)));
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => String(b % 10)).join('');
}

export function splitAccessSecret(raw: string): { accessId: string; passcode: string } {
  const str = String(raw || '');
  const sep = str.indexOf(':');
  if (sep < 0) {
    return {
      accessId: str.toUpperCase().replace(/[^A-Z0-9]/g, ''),
      passcode: '',
    };
  }
  return {
    accessId: str.slice(0, sep).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    passcode: normalizePasscode(str.slice(sep + 1)),
  };
}

export function buildAccessSecret(accessId: string, passcode?: string): string {
  const code = String(accessId || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pin = normalizePasscode(passcode || '');
  return pin ? `${code}:${pin}` : code;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeEmailInboxGrantId(email: string): Promise<string> {
  const clean = normalizeEmail(email);
  if (!isValidEmail(clean)) throw new Error(`無効なメールアドレスです: ${email}`);
  return sha256Hex(`shiori-email-inbox-v1:${clean}`);
}

export async function computeAdminInviteDocId(email: string): Promise<string> {
  const clean = normalizeEmail(email);
  if (!isValidEmail(clean)) throw new Error(`無効なメールアドレスです: ${email}`);
  return sha256Hex(`shiori-admin-invite-v1:${clean}`);
}

export function resolveParticipantBaseUrl(href: string = window.location.href): string {
  const url = new URL(href);
  url.pathname = url.pathname.replace(/\/studio-app(?:\/.*)?$/, '/');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function participantAppUrl(): string {
  return resolveParticipantBaseUrl();
}

export function participantJoinUrl(accessId: string, hasPasscode = false): string {
  const { accessId: normalized } = splitAccessSecret(accessId);
  const url = new URL(resolveParticipantBaseUrl());
  url.search = '';
  url.hash = hasPasscode
    ? `join=${encodeURIComponent(normalized)}&lock=1`
    : `join=${encodeURIComponent(normalized)}`;
  return url.toString();
}

const PWA_INSTALL_HINT =
  '📱 Safari（iPhone）/ Chrome（Android）で開いて「ホーム画面に追加」するとアプリとして使えます。';

export function buildLineShareUrl(text: string): string {
  return `https://line.me/R/share?text=${encodeURIComponent(String(text || '').trim())}`;
}

export function buildGmailComposeUrl(params: {
  to?: string[];
  subject: string;
  body: string;
}): string {
  const cleanTo = Array.from(
    new Set((params.to || []).map((e) => normalizeEmail(e)).filter((e) => isValidEmail(e)))
  );
  const query = new URLSearchParams();
  query.set('view', 'cm');
  query.set('fs', '1');
  if (cleanTo.length > 0) query.set('to', cleanTo.join(','));
  query.set('su', String(params.subject || '').trim());
  query.set('body', String(params.body || '').trim());
  return `https://mail.google.com/mail/?${query.toString()}`;
}

export function buildGuestInviteMessage(tripTitle: string, joinUrl: string, passcode?: string): string {
  const lines = [
    `「${tripTitle}」の旅のしおりを共有しました！`,
    '',
    '▼ 招待リンク',
    joinUrl,
  ];
  if (passcode) {
    lines.push('', `🔒 パスコード：${passcode}`, '（※リンクを開いてパスコードを入力してください）');
  }
  lines.push('', PWA_INSTALL_HINT);
  return lines.join('\n');
}

export function buildContactPasscodeMessage(tripTitle: string, appUrl: string, passcode?: string): string {
  const lines = [
    `「${tripTitle}」の旅のしおりをSHIORIで共有しました！`,
    'SHIORIを開いてGoogleログインするとしおり棚に届きます。',
    '',
    '▼ SHIORIを開く',
    appUrl,
  ];
  if (passcode) {
    lines.push('', `🔒 パスコード：${passcode}`);
  }
  lines.push('', PWA_INSTALL_HINT);
  return lines.join('\n');
}

function decodeCloudDraft(tripId: string, data: Record<string, unknown>, published: boolean): TripRecord {
  let tripRaw: unknown = {};
  let planningRaw: unknown = {};
  if (typeof data.payloadJson === 'string') {
    tripRaw = JSON.parse(data.payloadJson);
  } else if (data.payload && typeof data.payload === 'object') {
    tripRaw = data.payload;
  }
  if (typeof data.planningJson === 'string' && data.planningJson.trim()) {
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
          const { accessId, passcode } = splitAccessSecret(String(data.accessId || ''));
          return {
            id: d.id,
            roomId: String(data.roomId || d.id),
            tripId: String(data.tripId || ''),
            label: String(data.label || 'メンバー共有'),
            ledgerToken: String(data.ledgerToken || ''),
            accessId,
            ...(passcode ? { passcode } : {}),
            grantId: String(data.grantId || ''),
            status: String(data.status || 'active'),
            capacity: Number(data.capacity || 10),
            sharedMembers:
              data.sharedMembers && typeof data.sharedMembers === 'object'
                ? (data.sharedMembers as DistributionRecord['sharedMembers'])
                : {},
            sharedEmails:
              data.sharedEmails && typeof data.sharedEmails === 'object'
                ? (data.sharedEmails as DistributionRecord['sharedEmails'])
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
  adminEmail?: string;
  adminName?: string;
  allowCreateOverwrite?: boolean;
}): Promise<{ version: string; trip: Trip; planning: Planning; autoSyncedCreator?: boolean }> {
  const { publish, adminUid, adminEmail, adminName, alreadyPublished, expectedVersion } = params;
  const rawErrors = validateTripDraft(params.trip, params.planning);
  if (rawErrors.length) {
    throw new Error(rawErrors.join('\n'));
  }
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
        const { accessId, passcode } = splitAccessSecret(String(data.accessId || ''));
        activeDists.push({
          id: d.id,
          roomId: String(data.roomId || d.id),
          tripId,
          label: String(data.label || ''),
          ledgerToken: String(data.ledgerToken || ''),
          accessId,
          ...(passcode ? { passcode } : {}),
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
    if (latest.exists()) {
      const actualVersion = formatVersionToken(latest.data() as Record<string, unknown>);
      if (!expectedVersion && !params.allowCreateOverwrite) {
        throw new Error('同じ旅行IDのしおりがすでにクラウドに存在します。一覧を再読み込みするか、別のIDを使用してください。');
      }
      if (expectedVersion && actualVersion && actualVersion !== expectedVersion) {
        throw new Error('別のタブまたは管理者が先に更新しました。再読み込みしてから保存してください。');
      }
    }

    if (publish) {
      const distSnaps = await Promise.all(
        activeDists.map((dist) => tx.get(doc(db, 'adminDistributions', dist.id)))
      );
      activeDists.forEach((dist, idx) => {
        const distSnap = distSnaps[idx];
        const actual = distSnap.exists() ? (distSnap.data() as Record<string, unknown>) : null;
        if (!actual || actual.tripId !== tripId || actual.status !== 'active' || actual.grantId !== dist.grantId) {
          throw new Error('公開対象の共有ルームが変更されました。もう一度お試しください。');
        }
      });

      const seenGrants = new Set<string>();
      for (const dist of activeDists) {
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

  // Option 1: Auto-sync newly published trip to the creator's own Google account shelf
  // (Never mutate passcode-protected guest-only rooms or bump their capacity.)
  let autoSyncedCreator = false;
  if (publish) {
    try {
      let targetDist = activeDists.find((d) => !d.passcode);
      if (!targetDist && activeDists.length === 0) {
        targetDist = await createDistributionRoom({
          trip: cleanTrip,
          label: 'メンバー共有',
          capacity: 15,
          adminUid,
          passcode: generateRandomPasscode(4),
        });
      }
      if (targetDist) {
        if (VALID_MEMBER_UID.test(adminUid)) {
          await pushDistributionToMembers({
            distribution: targetDist,
            members: [
              {
                uid: adminUid,
                nickname: adminName || '管理者',
                lastTripId: tripId,
                lastLabel: targetDist.label,
                lastActiveMs: Date.now(),
              },
            ],
            adminUid,
          });
        }
        if (adminEmail && isValidEmail(adminEmail)) {
          await pushDistributionToEmails({
            distribution: targetDist,
            recipients: [{ email: adminEmail, nickname: adminName || adminEmail.split('@')[0] }],
            adminUid,
            includePasscode: true,
            tripTitle: cleanTrip.title,
          });
        }
        autoSyncedCreator = true;
      }
    } catch {
      // Best-effort creator auto-sync; publication already succeeded
    }
  }

  return { version: revision, trip: cleanTrip, planning: cleanPlan, autoSyncedCreator };
}

export async function createDistributionRoom(params: {
  trip: Trip;
  label: string;
  capacity: number;
  adminUid: string;
  passcode?: string;
  selectedMembers?: KnownMember[];
}): Promise<DistributionRecord> {
  const { trip, adminUid } = params;
  const label = (params.label.trim() || 'メンバー共有').slice(0, 80);
  const capacity = Math.min(50, Math.max(1, Math.round(params.capacity || 10)));
  const rawPasscode = params.passcode ?? '';
  const hasRawPasscode = String(rawPasscode).length > 0;
  const cleanPasscode = hasRawPasscode ? normalizePasscode(rawPasscode) : '';
  if (hasRawPasscode && !isValidPasscode(cleanPasscode)) {
    throw new Error('パスコードは4〜16文字（コロン・空白除く）で入力してください。');
  }
  const cleanTrip = stripPlanningForPublication(trip);
  const title = cleanTrip.title.trim().slice(0, 120) || '旅行しおり';
  const ledgerToken = randomToken();
  const roomId = `${cleanTrip.tripId}_${ledgerToken}`;
  const payloadJson = JSON.stringify(cleanTrip);
  if (utf8Bytes(payloadJson) > MAX_PAYLOAD_BYTES) {
    throw new Error('旅程データがサイズ上限（700KB）を超えています。');
  }

  let accessId = '';
  let accessSecret = '';
  let grantId = '';
  for (let i = 0; i < 4; i++) {
    accessId = randomAccessId();
    accessSecret = buildAccessSecret(accessId, cleanPasscode);
    grantId = await sha256Hex(accessSecret);
    const existing = await getDoc(doc(db, 'accessGrants', grantId));
    if (!existing.exists()) break;
    accessId = '';
  }
  if (!accessId) throw new Error('共有アクセスIDの生成に失敗しました。');

  const joinSecretHash = await sha256Hex(grantId);
  const buildRoomBatch = (hardened: boolean) => {
    const b = writeBatch(db);
    b.set(doc(db, 'rooms', roomId), {
      schemaVersion: 2,
      tripId: cleanTrip.tripId,
      label,
      status: 'active',
      capacity,
      members: {},
      accessIdHash: hardened ? joinSecretHash : grantId,
      ...(hardened ? { joinSecretHash } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: adminUid,
    });
    b.set(doc(db, 'adminDistributions', roomId), {
      roomId,
      tripId: cleanTrip.tripId,
      label,
      ledgerToken,
      accessId: accessSecret,
      grantId,
      status: 'active',
      capacity,
      createdAt: serverTimestamp(),
      createdBy: adminUid,
    });
    b.set(doc(db, 'accessGrants', grantId), {
      tripId: cleanTrip.tripId,
      roomId,
      ledgerToken,
      status: 'active',
      title,
      payloadJson,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: adminUid,
    });
    return b;
  };
  try {
    await buildRoomBatch(true).commit();
  } catch (err) {
    // Fallback for pre-hardening firestore.rules deployments
    if (String((err as { code?: string })?.code || '').includes('permission-denied')) {
      await buildRoomBatch(false).commit();
    } else {
      throw err;
    }
  }

  const dist: DistributionRecord = {
    id: roomId,
    roomId,
    tripId: trip.tripId,
    label,
    ledgerToken,
    accessId,
    ...(cleanPasscode ? { passcode: cleanPasscode } : {}),
    grantId,
    status: 'active',
    capacity,
    sharedMembers: {},
    sharedEmails: {},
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
    const revokedMembers =
      roomData.revokedMembers && typeof roomData.revokedMembers === 'object'
        ? { ...(roomData.revokedMembers as Record<string, boolean>) }
        : null;
    targets.forEach((t) => {
      roomMembers[t.uid] = true;
      sharedMembers[t.uid] = { nickname: t.nickname, sharedAt: nowIso };
      if (revokedMembers) delete revokedMembers[t.uid];
    });

    const totalDevices = Object.keys(roomMembers).length;
    if (totalDevices > 50) {
      throw new Error('1つの共有ルームに登録できる端末上限（50台）を超えています。');
    }
    const nextCap = Math.max(Number(roomData.capacity || 2), totalDevices);
    tx.update(roomRef, {
      members: roomMembers,
      capacity: nextCap,
      ...(revokedMembers ? { revokedMembers } : {}),
      updatedAt: serverTimestamp(),
    });
    tx.update(distRef, { sharedMembers, capacity: nextCap, updatedAt: serverTimestamp() });

    targets.forEach((t, idx) => {
      const prev = inboxSnaps[idx].exists() ? (inboxSnaps[idx].data() || {}) : {};
      const prevItems = (prev.items && typeof prev.items === 'object' ? prev.items : {}) as Record<string, unknown>;
      if (!(distribution.roomId in prevItems) && Object.keys(prevItems).length >= 200) {
        throw new Error(`「${t.nickname}」の受信箱が上限（200件）に達しています。`);
      }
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

// Option 2: Direct sharing via Gmail address (works even before recipient's first login!)
export async function pushDistributionToEmails(params: {
  distribution: DistributionRecord;
  recipients: Array<{ email: string; nickname?: string }>;
  adminUid: string;
  includePasscode?: boolean;
  tripTitle?: string;
}): Promise<number> {
  const { distribution, adminUid, includePasscode = false, tripTitle = '' } = params;
  const seen = new Set<string>();
  const targets: Array<{ email: string; nickname: string; inboxId: string }> = [];
  for (const r of params.recipients) {
    const email = normalizeEmail(r.email);
    if (!isValidEmail(email) || seen.has(email)) continue;
    seen.add(email);
    const inboxId = await computeEmailInboxGrantId(email);
    targets.push({
      email,
      nickname: (r.nickname || email.split('@')[0]).trim().slice(0, 40),
      inboxId,
    });
  }
  if (!targets.length) throw new Error('有効なGmailアドレスを1件以上入力してください。');

  const nowIso = new Date().toISOString();
  const distRef = doc(db, 'adminDistributions', distribution.id);
  const inboxRefs = targets.map((t) => doc(db, 'accessGrants', t.inboxId));
  const strictRefs = targets.map((t) => doc(db, 'userEmailInboxes', t.email));

  await runTransaction(db, async (tx) => {
    const [distSnap, ...allSnaps] = await Promise.all([
      tx.get(distRef),
      ...inboxRefs.map((r) => tx.get(r)),
      ...strictRefs.map((r) => tx.get(r)),
    ]);
    if (!distSnap.exists()) throw new Error('共有ルームが見つかりません。');
    const distData = distSnap.data() || {};
    if (distData.status !== 'active') throw new Error('有効な共有ルームのみ配信できます。');

    const existingSharedEmails =
      distData.sharedEmails && typeof distData.sharedEmails === 'object'
        ? (distData.sharedEmails as Record<string, { nickname: string; sharedAt: string }>)
        : {};
    const projectedSharedEmails = new Set([
      ...Object.keys(existingSharedEmails),
      ...targets.map((t) => t.email),
    ]);
    if (projectedSharedEmails.size > 100) {
      throw new Error('この共有ルームのメール共有上限（100件）を超えています。');
    }

    const tripId = String(distData.tripId || distribution.tripId);
    const ledgerToken = String(distData.ledgerToken || distribution.ledgerToken);
    const rawAccess = String(distData.accessId || buildAccessSecret(distribution.accessId, distribution.passcode));
    const { accessId: bareAccessId, passcode } = splitAccessSecret(rawAccess);
    const requiresPasscode = Boolean(passcode) && !includePasscode;
    const inboxAccessId = requiresPasscode ? bareAccessId : buildAccessSecret(bareAccessId, passcode);
    const grantId = requiresPasscode ? '' : String(distData.grantId || distribution.grantId);
    const label = String(distData.label || distribution.label || '').slice(0, 40);
    const itemTitle = String(tripTitle || '').trim().slice(0, 120);

    const mirrorPayload: Record<string, unknown> = {
      tripId,
      roomId: distribution.roomId,
      ledgerToken,
      accessId: inboxAccessId,
      grantId,
      label,
      sharedAt: nowIso,
      ...(itemTitle ? { title: itemTitle } : {}),
      ...(requiresPasscode ? { requiresPasscode: true } : {}),
    };
    // Never write plaintext passcodes or grantId into enumerable legacy accessGrants/{emailHash}.
    const legacyPayload: Record<string, unknown> = {
      tripId,
      roomId: distribution.roomId,
      ledgerToken,
      accessId: bareAccessId,
      grantId: '',
      label,
      sharedAt: nowIso,
      ...(itemTitle ? { title: itemTitle } : {}),
      ...(passcode ? { requiresPasscode: true } : {}),
    };

    const sharedEmails = { ...existingSharedEmails };
    const inboxSnaps = allSnaps.slice(0, targets.length);
    const strictSnaps = allSnaps.slice(targets.length);

    targets.forEach((t, idx) => {
      const prevLegacy = inboxSnaps[idx].exists() ? (inboxSnaps[idx].data() || {}) : {};
      const prevLegacyItems = (prevLegacy.items && typeof prevLegacy.items === 'object'
        ? prevLegacy.items
        : {}) as Record<string, unknown>;
      if (!(distribution.roomId in prevLegacyItems) && Object.keys(prevLegacyItems).length >= 200) {
        throw new Error(`${t.email} の受信箱が上限（200件）に達しています。`);
      }

      const prevStrict = strictSnaps[idx].exists() ? (strictSnaps[idx].data() || {}) : {};
      const prevStrictItems = (prevStrict.items && typeof prevStrict.items === 'object'
        ? prevStrict.items
        : {}) as Record<string, unknown>;
      if (!(distribution.roomId in prevStrictItems) && Object.keys(prevStrictItems).length >= 200) {
        throw new Error(`${t.email} の受信箱が上限（200件）に達しています。`);
      }

      sharedEmails[t.email] = { nickname: t.nickname, sharedAt: nowIso };
      tx.set(inboxRefs[idx], {
        kind: 'emailInbox',
        targetEmailHash: t.inboxId,
        status: 'active',
        items: {
          ...prevLegacyItems,
          [distribution.roomId]: legacyPayload,
        },
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
      tx.set(strictRefs[idx], {
        kind: 'verifiedEmailInbox',
        email: t.email,
        status: 'active',
        items: {
          ...prevStrictItems,
          [distribution.roomId]: mirrorPayload,
        },
        updatedAt: serverTimestamp(),
        updatedBy: adminUid,
      });
    });

    tx.update(distRef, { sharedEmails, updatedAt: serverTimestamp() });
  });

  return targets.length;
}

// Reusable member groups & Google Contacts stored in accessGrants/admin_member_groups_v1
// (Reserved CONTACTS_GROUP_ID avoids any firestore.rules changes.)
async function loadRawGroupsDoc(): Promise<MemberGroup[]> {
  try {
    const snap = await getDoc(doc(db, 'accessGrants', MEMBER_GROUPS_DOC_ID));
    if (!snap.exists()) return [];
    const groups = snap.data()?.groups;
    return Array.isArray(groups) ? (groups as MemberGroup[]) : [];
  } catch {
    return [];
  }
}

export async function loadMemberGroups(): Promise<MemberGroup[]> {
  const all = await loadRawGroupsDoc();
  return all.filter((g) => g && g.id !== CONTACTS_GROUP_ID);
}

export async function saveMemberGroups(groups: MemberGroup[], adminUid: string): Promise<void> {
  const ref = doc(db, 'accessGrants', MEMBER_GROUPS_DOC_ID);
  const filtered = groups.filter((g) => g && g.id !== CONTACTS_GROUP_ID);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists() && Array.isArray(snap.data()?.groups)
      ? (snap.data()?.groups as MemberGroup[])
      : [];
    const contactsEntry = existing.find((g) => g && g.id === CONTACTS_GROUP_ID);
    const maxUserGroups = contactsEntry ? 99 : 100;
    if (filtered.length > maxUserGroups) {
      throw new Error(`メンバーグループは最大${maxUserGroups}件まで保存できます。`);
    }
    tx.set(ref, {
      kind: 'memberGroupsDirectory',
      status: 'directory',
      groups: contactsEntry ? [contactsEntry, ...filtered] : filtered,
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    });
  });
}

export async function loadGoogleContacts(): Promise<GoogleContact[]> {
  const all = await loadRawGroupsDoc();
  const entry = all.find((g) => g && g.id === CONTACTS_GROUP_ID);
  if (!entry || !Array.isArray(entry.members)) return [];
  const byEmail = new Map<string, GoogleContact>();
  for (const m of entry.members) {
    const email = normalizeEmail(m?.email || '');
    if (!isValidEmail(email)) continue;
    const nickname = String(m?.nickname || email.split('@')[0]).trim().slice(0, 40) || email.split('@')[0];
    byEmail.set(email, { email, nickname });
  }
  return Array.from(byEmail.values()).sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'));
}

export async function saveGoogleContacts(contacts: GoogleContact[], adminUid: string): Promise<void> {
  const ref = doc(db, 'accessGrants', MEMBER_GROUPS_DOC_ID);
  const byEmail = new Map<string, GoogleContact>();
  for (const c of contacts) {
    const email = normalizeEmail(c?.email || '');
    if (!isValidEmail(email)) continue;
    const nickname = String(c?.nickname || email.split('@')[0]).trim().slice(0, 40) || email.split('@')[0];
    byEmail.set(email, { email, nickname });
  }
  const contactsEntry: MemberGroup = {
    id: CONTACTS_GROUP_ID,
    name: 'Google連絡先',
    members: Array.from(byEmail.values()),
  };
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists() && Array.isArray(snap.data()?.groups)
      ? (snap.data()?.groups as MemberGroup[])
      : [];
    const otherGroups = existing.filter((g) => g && g.id !== CONTACTS_GROUP_ID);
    if (otherGroups.length >= 100) {
      throw new Error('メンバーグループ数が上限（100件）に達しているため連絡先を保存できません。不要なグループを1件以上削除してください。');
    }
    tx.set(ref, {
      kind: 'memberGroupsDirectory',
      status: 'directory',
      groups: [contactsEntry, ...otherGroups],
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    });
  });
}

export function mergeGoogleContacts(
  sources: {
    saved?: GoogleContact[];
    admins?: GoogleContact[];
    members?: GoogleContact[];
    history?: GoogleContact[];
    groups?: GoogleContact[];
  },
  excludeEmail?: string
): GoogleContact[] {
  const excluded = normalizeEmail(excludeEmail || '');
  const savedSet = new Set<string>();
  for (const c of sources.saved || []) {
    const email = normalizeEmail(c?.email || '');
    if (isValidEmail(email)) savedSet.add(email);
  }

  const byEmail = new Map<string, GoogleContact>();
  const add = (list: GoogleContact[] | undefined, source: NonNullable<GoogleContact['source']>) => {
    for (const item of list || []) {
      const email = normalizeEmail(item?.email || '');
      if (!isValidEmail(email)) continue;
      if (excluded && email === excluded && !savedSet.has(email)) continue;
      const prefix = email.split('@')[0];
      const rawNick = String(item?.nickname || '').trim().slice(0, 40);
      const nickname = rawNick || prefix;
      const prev = byEmail.get(email);
      if (!prev) {
        byEmail.set(email, { email, nickname, source });
      } else if (prev.nickname === prefix && rawNick && rawNick !== prefix) {
        byEmail.set(email, { email, nickname: rawNick, source: prev.source });
      }
    }
  };

  add(sources.saved, 'saved');
  add(sources.admins, 'admin');
  add(sources.members, 'member');
  add(sources.history, 'history');
  add(sources.groups, 'group');

  return Array.from(byEmail.values()).sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'));
}

export async function loadDiscoveredGoogleContacts(
  distributions: DistributionRecord[],
  groups: MemberGroup[],
  excludeEmail?: string
): Promise<GoogleContact[]> {
  const savedPromise = loadGoogleContacts().catch(() => [] as GoogleContact[]);
  const adminsPromise = Promise.all([
    loadAdminRoles().catch(() => [] as AdminRoleRecord[]),
    loadPendingAdminInvites().catch(() => [] as PendingAdminInvite[]),
  ]).then(([roles, invites]) => {
    const list: GoogleContact[] = [];
    for (const r of roles) {
      if (r.email) list.push({ email: r.email, nickname: r.name || r.email.split('@')[0], source: 'admin' });
    }
    for (const inv of invites) {
      if (inv.email) list.push({ email: inv.email, nickname: inv.name || inv.email.split('@')[0], source: 'admin' });
    }
    return list;
  });

  const history: GoogleContact[] = [];
  for (const dist of distributions) {
    const entries = dist.sharedEmails || {};
    for (const [rawEmail, meta] of Object.entries(entries)) {
      const email = normalizeEmail(rawEmail);
      if (!isValidEmail(email)) continue;
      history.push({
        email,
        nickname: String(meta?.nickname || email.split('@')[0]).trim() || email.split('@')[0],
        source: 'history',
      });
    }
  }

  const emailInboxesPromise = getDocs(collection(db, 'userEmailInboxes'))
    .then((snap) => {
      const extra: GoogleContact[] = [];
      snap.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const email = normalizeEmail(typeof data.email === 'string' ? data.email : d.id);
        if (isValidEmail(email)) {
          extra.push({ email, nickname: email.split('@')[0], source: 'history' });
        }
      });
      return extra;
    })
    .catch(() => [] as GoogleContact[]);

  const membersPromise = getDocs(collection(db, 'userShelves'))
    .then((snap) => {
      const list: GoogleContact[] = [];
      snap.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const email = normalizeEmail(typeof data.email === 'string' ? data.email : '');
        if (!isValidEmail(email)) return;
        const nickname = String(data.nickname || email.split('@')[0]).trim().slice(0, 40) || email.split('@')[0];
        list.push({ email, nickname, source: 'member' });
      });
      return list;
    })
    .catch(() => [] as GoogleContact[]);

  const groupContacts: GoogleContact[] = [];
  for (const grp of groups) {
    for (const m of grp.members || []) {
      const email = normalizeEmail(m?.email || '');
      if (!isValidEmail(email)) continue;
      groupContacts.push({
        email,
        nickname: String(m?.nickname || email.split('@')[0]).trim() || email.split('@')[0],
        source: 'group',
      });
    }
  }

  const [saved, admins, extraHistory, members] = await Promise.all([
    savedPromise,
    adminsPromise,
    emailInboxesPromise,
    membersPromise,
  ]);

  return mergeGoogleContacts(
    {
      saved,
      admins,
      members,
      history: [...history, ...extraHistory],
      groups: groupContacts,
    },
    excludeEmail
  );
}

// Option 3: Sync Studio preferences (Google Maps API Key & Map Style) per admin account
export async function loadAdminStudioPrefs(uid: string): Promise<AdminStudioPrefs | null> {
  try {
    const privateSnap = await getDoc(doc(db, 'admins', uid, 'private', 'studioPrefs'));
    if (privateSnap.exists()) {
      const raw = privateSnap.data();
      if (raw && typeof raw === 'object') return raw as AdminStudioPrefs;
    }
  } catch {
    // Fall back to legacy admins/{uid}.studioPrefs if private subcollection rule is not deployed yet
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) return null;
    const raw = snap.data()?.studioPrefs;
    if (!raw || typeof raw !== 'object') return null;
    return raw as AdminStudioPrefs;
  } catch {
    return null;
  }
}

export async function saveAdminStudioPrefs(
  uid: string,
  prefs: Partial<AdminStudioPrefs>
): Promise<boolean> {
  try {
    const privateRef = doc(db, 'admins', uid, 'private', 'studioPrefs');
    let prev: Record<string, unknown> = {};
    try {
      const privateSnap = await getDoc(privateRef);
      if (privateSnap.exists() && privateSnap.data() && typeof privateSnap.data() === 'object') {
        prev = privateSnap.data() as Record<string, unknown>;
      }
    } catch {
      // ignore read failure and fall back below
    }
    if (Object.keys(prev).length === 0) {
      try {
        const legacySnap = await getDoc(doc(db, 'admins', uid));
        if (legacySnap.exists() && legacySnap.data()?.studioPrefs && typeof legacySnap.data()?.studioPrefs === 'object') {
          prev = legacySnap.data()?.studioPrefs as Record<string, unknown>;
        }
      } catch {
        // ignore
      }
    }
    const merged: Record<string, unknown> = {
      ...prev,
      ...prefs,
      updatedAt: new Date().toISOString(),
    };
    if (merged.googleMapsApiKey === undefined) delete merged.googleMapsApiKey;
    if (merged.mapStyle === undefined) delete merged.mapStyle;
    try {
      await setDoc(privateRef, merged, { merge: true });
      // Remove legacy plaintext API key from shared admins/{uid} doc on best-effort basis
      try {
        await setDoc(
          doc(db, 'admins', uid),
          { studioPrefs: deleteField(), updatedAt: serverTimestamp() },
          { merge: true }
        );
      } catch {
        // non-fatal cleanup
      }
      return true;
    } catch (err) {
      if (!String((err as { code?: string })?.code || '').includes('permission-denied')) {
        throw err;
      }
      // Fallback only if private subcollection rule hasn't been deployed yet
      await setDoc(
        doc(db, 'admins', uid),
        { studioPrefs: merged, updatedAt: serverTimestamp() },
        { merge: true }
      );
      return true;
    }
  } catch {
    return false;
  }
}

// Option 4: Co-editor invitations by Gmail address
export async function loadPendingAdminInvites(): Promise<PendingAdminInvite[]> {
  try {
    const snap = await getDoc(doc(db, 'accessGrants', PENDING_INVITES_DOC_ID));
    if (!snap.exists()) return [];
    const items = (snap.data()?.items || {}) as Record<string, Record<string, unknown>>;
    return Object.entries(items)
      .map(([emailHash, d]) => ({
        emailHash,
        email: String(d.email || ''),
        name: String(d.name || ''),
        role: (d.role === 'owner' ? 'owner' : 'editor') as 'owner' | 'editor',
        status: (d.status === 'accepted' ? 'accepted' : 'pending') as 'pending' | 'accepted',
        invitedAt: toDate(d.invitedAt),
        invitedBy: typeof d.invitedBy === 'string' ? d.invitedBy : undefined,
      }))
      .sort((a, b) => (b.invitedAt?.getTime() || 0) - (a.invitedAt?.getTime() || 0));
  } catch {
    return [];
  }
}

export async function inviteAdminByEmail(params: {
  email: string;
  name: string;
  role: 'owner' | 'editor';
  invitedBy: string;
}): Promise<PendingAdminInvite> {
  const email = normalizeEmail(params.email);
  if (!isValidEmail(email)) throw new Error('有効なGmailアドレスを入力してください。');
  const emailHash = await computeAdminInviteDocId(email);
  const name = (params.name.trim() || email.split('@')[0]).slice(0, 80);
  const nowIso = new Date().toISOString();

  const inviteRef = doc(db, 'accessGrants', emailHash);
  const listRef = doc(db, 'accessGrants', PENDING_INVITES_DOC_ID);
  await runTransaction(db, async (tx) => {
    const listSnap = await tx.get(listRef);
    const prevItems = (listSnap.exists() && listSnap.data()?.items && typeof listSnap.data()?.items === 'object'
      ? { ...(listSnap.data()?.items as Record<string, unknown>) }
      : {}) as Record<string, unknown>;
    if (!(emailHash in prevItems) && Object.keys(prevItems).length >= 200) {
      throw new Error('保留中の管理者招待が上限（200件）に達しています。不要な招待を取り消してください。');
    }
    tx.set(inviteRef, {
      kind: 'adminInvite',
      emailHash,
      email,
      name,
      role: params.role,
      status: 'pending',
      invitedBy: params.invitedBy,
      invitedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
    tx.set(listRef, {
      kind: 'pendingAdminInvitesDirectory',
      status: 'directory',
      items: {
        ...prevItems,
        [emailHash]: {
          email,
          name,
          role: params.role,
          status: 'pending',
          invitedBy: params.invitedBy,
          invitedAt: nowIso,
        },
      },
      updatedAt: serverTimestamp(),
    });
  });

  return {
    emailHash,
    email,
    name,
    role: params.role,
    status: 'pending',
    invitedAt: new Date(nowIso),
    invitedBy: params.invitedBy,
  };
}

export async function revokeAdminInvite(emailHash: string): Promise<void> {
  const inviteRef = doc(db, 'accessGrants', emailHash);
  const listRef = doc(db, 'accessGrants', PENDING_INVITES_DOC_ID);
  await runTransaction(db, async (tx) => {
    const [inviteSnap, listSnap] = await Promise.all([tx.get(inviteRef), tx.get(listRef)]);
    if (inviteSnap.exists()) {
      tx.set(inviteRef, { status: 'revoked', updatedAt: serverTimestamp() }, { merge: true });
    }
    if (listSnap.exists()) {
      const prevItems = (listSnap.data()?.items && typeof listSnap.data()?.items === 'object'
        ? { ...(listSnap.data()?.items as Record<string, unknown>) }
        : {}) as Record<string, unknown>;
      delete prevItems[emailHash];
      tx.set(listRef, {
        kind: 'pendingAdminInvitesDirectory',
        status: 'directory',
        items: prevItems,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function markAdminInviteAccepted(email: string): Promise<void> {
  const clean = normalizeEmail(email);
  if (!isValidEmail(clean)) return;
  try {
    const emailHash = await computeAdminInviteDocId(clean);
    const inviteRef = doc(db, 'accessGrants', emailHash);
    const listRef = doc(db, 'accessGrants', PENDING_INVITES_DOC_ID);
    await runTransaction(db, async (tx) => {
      const [inviteSnap, listSnap] = await Promise.all([tx.get(inviteRef), tx.get(listRef)]);
      if (inviteSnap.exists() && inviteSnap.data()?.status === 'pending') {
        tx.set(inviteRef, { status: 'accepted', updatedAt: serverTimestamp() }, { merge: true });
      }
      if (listSnap.exists()) {
        const prevItems = (listSnap.data()?.items && typeof listSnap.data()?.items === 'object'
          ? { ...(listSnap.data()?.items as Record<string, Record<string, unknown>>) }
          : {}) as Record<string, Record<string, unknown>>;
        if (prevItems[emailHash] && prevItems[emailHash].status === 'pending') {
          prevItems[emailHash] = { ...prevItems[emailHash], status: 'accepted' };
          tx.set(listRef, { items: prevItems, updatedAt: serverTimestamp() }, { merge: true });
        }
      }
    });
  } catch {
    // Best-effort invite state cleanup
  }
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
      email: typeof data.email === 'string' && data.email.trim() ? normalizeEmail(data.email) : undefined,
      updatedAt: toDate(data.updatedAt),
    };
  });
}

export async function saveAdminRole(role: {
  uid: string;
  name: string;
  email?: string;
  role: 'owner' | 'editor';
  active: boolean;
}): Promise<void> {
  const cleanUid = role.uid.trim();
  if (!cleanUid) throw new Error('UIDを入力してください。');
  const cleanEmail = role.email ? normalizeEmail(role.email) : '';
  await setDoc(
    doc(db, 'admins', cleanUid),
    {
      name: (role.name.trim() || 'Admin').slice(0, 80),
      ...(cleanEmail && isValidEmail(cleanEmail) ? { email: cleanEmail } : {}),
      role: role.role,
      active: role.active,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

// Subscribe to participant suggestions across all active rooms of a trip
export function subscribeTripSuggestions(
  distributions: DistributionRecord[],
  tripId: string,
  onChange: (items: RoomSuggestion[]) => void
): () => void {
  const activeRooms = distributions.filter((d) => d.tripId === tripId && d.status === 'active');
  if (!activeRooms.length) {
    onChange([]);
    return () => {};
  }

  const byRoom = new Map<string, RoomSuggestion[]>();
  const emit = () => {
    const merged: RoomSuggestion[] = [];
    byRoom.forEach((list) => merged.push(...list));
    const statusOrder = { open: 0, adopted: 1, declined: 2, withdrawn: 3 };
    merged.sort((a, b) => {
      const sd = (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
      if (sd !== 0) return sd;
      if (b.likesCount !== a.likesCount) return b.likesCount - a.likesCount;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    onChange(merged);
  };

  const unsubs = activeRooms.map((dist) =>
    onSnapshot(
      collection(db, 'rooms', dist.roomId, 'suggestions'),
      (snap) => {
        const list: RoomSuggestion[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const likes = data.likes && typeof data.likes === 'object' ? Object.keys(data.likes as object).length : 0;
          const rawStatus = String(data.status || 'open');
          const status: RoomSuggestion['status'] =
            rawStatus === 'adopted' || rawStatus === 'declined' || rawStatus === 'withdrawn'
              ? rawStatus
              : 'open';
          return {
            id: d.id,
            roomId: dist.roomId,
            roomLabel: dist.label,
            title: String(data.title || '提案スポット'),
            comment: typeof data.comment === 'string' ? data.comment : undefined,
            mapQuery: typeof data.mapQuery === 'string' ? data.mapQuery : undefined,
            mapUrl: typeof data.mapUrl === 'string' ? data.mapUrl : undefined,
            creatorUid: String(data.creatorUid || ''),
            creatorName: String(data.creatorName || '参加者'),
            status,
            likesCount: likes,
            createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
          };
        });
        byRoom.set(dist.roomId, list);
        emit();
      },
      () => {
        // Ignore transient permission errors on rooms without suggestion access
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function updateSuggestionStatus(
  roomId: string,
  suggestionId: string,
  status: 'open' | 'adopted' | 'declined'
): Promise<void> {
  const ref = doc(db, 'rooms', roomId, 'suggestions', suggestionId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      throw new Error('提案が見つかりません。すでに削除された可能性があります。');
    }
    if (snap.data()?.status === 'withdrawn') {
      throw new Error('この提案は参加者により取り下げられました。');
    }
    tx.set(ref, { status, updatedAt: new Date().toISOString() }, { merge: true });
  });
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
