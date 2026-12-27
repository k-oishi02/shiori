// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock('../firebase', () => ({ db: { __mock: true } }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
  deleteField: () => ({ __delete: true }),
  doc: (base: unknown, ...segs: string[]) => ({
    path: typeof base === 'object' && base && 'path' in base ? `${(base as { path: string }).path}/${segs.join('/') || 'auto'}` : segs.join('/'),
  }),
  getDoc: vi.fn(),
  getDocs: fsMocks.getDocs,
  limit: vi.fn(),
  onSnapshot: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  runTransaction: fsMocks.runTransaction,
  serverTimestamp: () => 'SERVER_TS',
  setDoc: vi.fn(),
  writeBatch: vi.fn(),
}));

import {
  buildAccessSecret,
  buildContactPasscodeMessage,
  buildGmailComposeUrl,
  buildGuestInviteMessage,
  buildLineShareUrl,
  computeAdminInviteDocId,
  computeEmailInboxGrantId,
  generateRandomPasscode,
  isValidEmail,
  isValidPasscode,
  mergeGoogleContacts,
  normalizeEmail,
  normalizePasscode,
  participantJoinUrl,
  randomToken,
  resolveParticipantBaseUrl,
  saveOrPublishTrip,
  splitAccessSecret,
} from '../firestoreAdmin';

describe('firestoreAdmin helpers', () => {
  it('generates exact 43-char base64url ledger tokens compatible with participant PWA', () => {
    const t1 = randomToken();
    const t2 = randomToken();
    expect(t1).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t2).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t1).not.toBe(t2);
  });

  it('normalizes and validates Gmail addresses properly', () => {
    expect(normalizeEmail('  User@Gmail.COM ')).toBe('user@gmail.com');
    expect(isValidEmail('user@gmail.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });

  it('computes deterministic SHA-256 doc IDs for email inbox and admin invites', async () => {
    const a = await computeEmailInboxGrantId('User@Gmail.com');
    const b = await computeEmailInboxGrantId('user@gmail.com');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);

    const inv = await computeAdminInviteDocId('user@gmail.com');
    expect(inv).toMatch(/^[0-9a-f]{64}$/);
    expect(inv).not.toBe(a);
  });

  it('normalizes, validates, and randomly generates passcodes', () => {
    expect(normalizePasscode('  48 29:abc ')).toBe('4829abc');
    expect(normalizePasscode('12345678901234567890')).toHaveLength(16);
    expect(isValidPasscode('123')).toBe(false);
    expect(isValidPasscode('4829')).toBe(true);
    expect(isValidPasscode('tabi-2026')).toBe(true);
    expect(isValidPasscode('12:3')).toBe(false);

    const pin = generateRandomPasscode(4);
    expect(pin).toMatch(/^\d{4}$/);
    const longPin = generateRandomPasscode(8);
    expect(longPin).toMatch(/^\d{8}$/);
  });

  it('builds and splits accessId:passcode secrets cleanly', () => {
    expect(buildAccessSecret('abcd-2345-efgh', '4829')).toBe('ABCD2345EFGH:4829');
    expect(buildAccessSecret('abcd-2345-efgh', '')).toBe('ABCD2345EFGH');

    expect(splitAccessSecret('ABCD2345EFGH:4829')).toEqual({
      accessId: 'ABCD2345EFGH',
      passcode: '4829',
    });
    expect(splitAccessSecret('abcd-2345-efgh')).toEqual({
      accessId: 'ABCD2345EFGH',
      passcode: '',
    });
  });

  it('never leaks passcodes inside participantJoinUrl and marks locked links with &lock=1', () => {
    const unlocked = participantJoinUrl('ABCD2345EFGH', false);
    expect(unlocked).toContain('#join=ABCD2345EFGH');
    expect(unlocked).not.toContain('lock=1');

    const locked = participantJoinUrl('ABCD2345EFGH:4829', true);
    expect(locked).toContain('#join=ABCD2345EFGH&lock=1');
    expect(locked).not.toContain('4829');
  });

  it('resolves participant base URL safely with or without trailing slash on /studio-app', () => {
    expect(resolveParticipantBaseUrl('https://k-oishi02.github.io/shiori/studio-app/')).toBe(
      'https://k-oishi02.github.io/shiori/'
    );
    expect(resolveParticipantBaseUrl('https://k-oishi02.github.io/shiori/studio-app')).toBe(
      'https://k-oishi02.github.io/shiori/'
    );
    expect(resolveParticipantBaseUrl('https://k-oishi02.github.io/shiori/studio-app/index.html')).toBe(
      'https://k-oishi02.github.io/shiori/'
    );
    expect(resolveParticipantBaseUrl('http://localhost:4173/studio-app/')).toBe(
      'http://localhost:4173/'
    );
  });

  it('merges and deduplicates Google contacts by priority, upgrades prefix nicknames, and filters self', () => {
    const merged = mergeGoogleContacts(
      {
        saved: [
          { email: 'Taro@Gmail.com', nickname: 'taro' },
          { email: 'Owner@Gmail.com', nickname: '自分' },
        ],
        admins: [
          { email: 'admin@gmail.com', nickname: '共同編集者A' },
          { email: 'owner@gmail.com', nickname: 'オーナー' },
        ],
        members: [
          { email: 'taro@gmail.com', nickname: 'たろう' },
          { email: 'hana@gmail.com', nickname: 'はなこ' },
        ],
        history: [
          { email: 'Hana@Gmail.com', nickname: 'hana' },
          { email: 'guest@gmail.com', nickname: 'ゲスト1' },
          { email: 'owner@gmail.com', nickname: 'owner' },
        ],
        groups: [
          { email: 'circle@gmail.com', nickname: 'サークル友人' },
          { email: 'bad-email', nickname: '無効' },
        ],
      },
      'owner@gmail.com'
    );

    expect(merged.find((c) => c.email === 'owner@gmail.com')).toEqual({
      email: 'owner@gmail.com',
      nickname: '自分',
      source: 'saved',
    });
    expect(merged.find((c) => c.email === 'taro@gmail.com')).toEqual({
      email: 'taro@gmail.com',
      nickname: 'たろう',
      source: 'saved',
    });
    expect(merged.find((c) => c.email === 'hana@gmail.com')).toEqual({
      email: 'hana@gmail.com',
      nickname: 'はなこ',
      source: 'member',
    });
    expect(merged.find((c) => c.email === 'admin@gmail.com')?.source).toBe('admin');
    expect(merged.find((c) => c.email === 'guest@gmail.com')?.source).toBe('history');
    expect(merged.find((c) => c.email === 'circle@gmail.com')?.source).toBe('group');
    expect(merged.some((c) => c.email === 'bad-email')).toBe(false);

    // Exclude owner when NOT in saved
    const withoutSavedOwner = mergeGoogleContacts(
      { admins: [{ email: 'owner@gmail.com', nickname: 'オーナー' }] },
      'owner@gmail.com'
    );
    expect(withoutSavedOwner).toEqual([]);
  });

  it('builds properly encoded LINE share URLs and invite/contact passcode messages with install guide', () => {
    const joinUrl = 'https://k-oishi02.github.io/shiori/#join=ABCD2345EFGH&lock=1';
    const guestWithPin = buildGuestInviteMessage('函館旅行', joinUrl, '4829');
    expect(guestWithPin).toContain('函館旅行');
    expect(guestWithPin).toContain(joinUrl);
    expect(guestWithPin).toContain('4829');
    expect(guestWithPin).toContain('ホーム画面に追加');

    const guestWithoutPin = buildGuestInviteMessage('函館旅行', joinUrl);
    expect(guestWithoutPin).toContain(joinUrl);
    expect(guestWithoutPin).not.toContain('パスコード');
    expect(guestWithoutPin).toContain('ホーム画面に追加');

    const appUrl = 'https://k-oishi02.github.io/shiori/';
    const contactMsg = buildContactPasscodeMessage('函館旅行', appUrl, '4829');
    expect(contactMsg).toContain('Googleログイン');
    expect(contactMsg).toContain(appUrl);
    expect(contactMsg).toContain('4829');
    expect(contactMsg).toContain('ホーム画面に追加');

    const contactNoPin = buildContactPasscodeMessage('函館旅行', appUrl);
    expect(contactNoPin).toContain(appUrl);
    expect(contactNoPin).not.toContain('パスコード');
    expect(contactNoPin).toContain('ホーム画面に追加');

    const lineUrl = buildLineShareUrl(guestWithPin);
    expect(lineUrl.startsWith('https://line.me/R/share?text=')).toBe(true);
    expect(decodeURIComponent(lineUrl.replace('https://line.me/R/share?text=', ''))).toBe(guestWithPin);
  });

  it('builds Gmail compose URLs with deduplicated valid recipients and omits to when empty', () => {
    const url = buildGmailComposeUrl({
      to: ['Taro@Gmail.com', 'taro@gmail.com', 'invalid', 'hana@gmail.com'],
      subject: '【SHIORI】「函館旅行」の旅のしおり共有',
      body: '本文テスト\nホーム画面に追加',
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://mail.google.com/mail/');
    expect(parsed.searchParams.get('view')).toBe('cm');
    expect(parsed.searchParams.get('fs')).toBe('1');
    expect(parsed.searchParams.get('to')).toBe('taro@gmail.com,hana@gmail.com');
    expect(parsed.searchParams.get('su')).toBe('【SHIORI】「函館旅行」の旅のしおり共有');
    expect(parsed.searchParams.get('body')).toBe('本文テスト\nホーム画面に追加');

    const emptyTo = new URL(buildGmailComposeUrl({ to: [], subject: '件名', body: '本文' }));
    expect(emptyTo.searchParams.has('to')).toBe(false);
  });

  it('saveOrPublishTrip executes all tx.get reads before any tx.set writes when republishing with 2+ active rooms', async () => {
    const ops: string[] = [];
    const distRows = [
      { id: 'room-1', data: () => ({ tripId: 'trip-multi', status: 'active', grantId: 'grant-1', accessId: 'ABCD2345EFGH', ledgerToken: 'A'.repeat(43), label: 'Room 1' }) },
      { id: 'room-2', data: () => ({ tripId: 'trip-multi', status: 'active', grantId: 'grant-2', accessId: 'WXYZ23456789', ledgerToken: 'B'.repeat(43), label: 'Room 2' }) },
    ];
    fsMocks.getDocs.mockResolvedValueOnce({
      forEach: (cb: (d: (typeof distRows)[number]) => void) => distRows.forEach(cb),
    });
    fsMocks.runTransaction.mockImplementationOnce(async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
      let wrote = false;
      const tx = {
        get: async (ref: { path: string }) => {
          ops.push(`get:${ref.path}`);
          if (wrote) throw new Error('Firestore transactions require all reads to be executed before all writes');
          if (ref.path === 'adminDistributions/room-1') {
            return { exists: () => true, data: () => ({ tripId: 'trip-multi', status: 'active', grantId: 'grant-1' }) };
          }
          if (ref.path === 'adminDistributions/room-2') {
            return { exists: () => true, data: () => ({ tripId: 'trip-multi', status: 'active', grantId: 'grant-2' }) };
          }
          return { exists: () => false, data: () => undefined };
        },
        set: (ref: { path: string }) => {
          wrote = true;
          ops.push(`set:${ref.path}`);
        },
      };
      await fn(tx);
    });

    await saveOrPublishTrip({
      trip: {
        schemaVersion: 2,
        tripId: 'trip-multi',
        title: 'マルチルーム再公開テスト',
        subtitle: '',
        catchphrase: '',
        startDate: '2026-12-27',
        endDate: '2026-12-27',
        theme: { mode: 'auto', accent: '#6e7be2', atmosphere: 'ocean' },
        features: { nowMode: true, expenses: true, notifications: true },
        dayLabels: { day1: 'DAY 1' },
        daySettings: { day1: {} },
        days: { day1: [] },
        checklist: [],
        weatherLocations: {},
        archived: false,
      },
      planning: { schemaVersion: 3, candidates: [], notes: '', lastSavedAt: '2026-12-27T00:00:00Z' },
      expectedVersion: '',
      alreadyPublished: true,
      publish: true,
      adminUid: 'admin-owner-1234',
    });

    const firstSetIdx = ops.findIndex((op) => op.startsWith('set:'));
    const lastGetIdx = ops.map((op, i) => (op.startsWith('get:') ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    expect(firstSetIdx).toBeGreaterThan(lastGetIdx);
    expect(ops.slice(0, firstSetIdx)).toContain('get:adminDistributions/room-1');
    expect(ops.slice(0, firstSetIdx)).toContain('get:adminDistributions/room-2');
  });
});
