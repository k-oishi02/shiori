import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TRIP_ACCESS_KEY,
  accessRegistrationErrorMessage,
  saveTripAccess,
  storedTripAccess,
} from '../src/viewer-router.js';
import {
  mergeShelfAccessEntries,
  selectLatestActiveDistributions,
} from '../src/trip-store.js';
import { changeSuggestionStatusTransaction } from '../src/admin-trip-store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALID_LEDGER = 'C'.repeat(43);

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear(),
  };
}

describe('Passcode-protected invites & contact-sharing security', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
  });

  it('preserves passcode safely in saveTripAccess / storedTripAccess and strips colon/whitespace', () => {
    saveTripAccess('trip_pin_1', {
      ledger: VALID_LEDGER,
      accessId: 'ABCD2345EFGH',
      passcode: ' 48:29 ',
      grantId: 'grant_pin_1',
    });
    const loaded = storedTripAccess('trip_pin_1');
    assert.deepEqual(loaded, {
      ledger: VALID_LEDGER,
      accessId: 'ABCD2345EFGH',
      passcode: '4829',
      grantId: 'grant_pin_1',
    });

    saveTripAccess('trip_legacy', {
      ledger: VALID_LEDGER,
      accessId: 'WXYZ23456789',
      grantId: 'grant_legacy',
    });
    const legacy = storedTripAccess('trip_legacy');
    assert.deepEqual(legacy, {
      ledger: VALID_LEDGER,
      accessId: 'WXYZ23456789',
      grantId: 'grant_legacy',
    });
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, 'passcode'), false);

    const raw = JSON.parse(globalThis.localStorage.getItem(TRIP_ACCESS_KEY));
    assert.equal(raw.trip_pin_1.passcode, '4829');
  });

  it('formats passcode-invalid, full, timeout, and invalid registration errors in Japanese', () => {
    assert.match(accessRegistrationErrorMessage({ code: 'access/passcode-invalid' }), /パスコードが正しくありません/);
    assert.match(accessRegistrationErrorMessage({ code: 'access/full' }), /定員に達しています/);
    assert.match(accessRegistrationErrorMessage({ code: 'access/timeout' }), /タイムアウトしました/);
    assert.match(accessRegistrationErrorMessage({ code: 'access/unavailable' }), /タイムアウトしました/);
    assert.match(accessRegistrationErrorMessage({ code: 'access/invalid' }), /パスコード/);
  });

  it('parses CODE:PASSCODE secrets in trip-store shelf sync and admin distribution selection', () => {
    const { merged, addedTripIds } = mergeShelfAccessEntries({}, {
      trip_secret: {
        accessId: 'ABCD2345EFGH:4829',
        ledgerToken: VALID_LEDGER,
        grantId: 'g-sec',
        sharedAt: '2026-12-21T00:00:00Z',
      },
    });
    assert.deepEqual(addedTripIds, ['trip_secret']);
    assert.equal(merged.trip_secret.accessId, 'ABCD2345EFGH');
    assert.equal(merged.trip_secret.passcode, '4829');

    const dists = selectLatestActiveDistributions([
      {
        status: 'active',
        tripId: 'trip_secret',
        accessId: 'ABCD2345EFGH:9102',
        ledgerToken: VALID_LEDGER,
        grantId: 'g-dist',
        updatedAt: { seconds: 500 },
      },
    ]);
    assert.equal(dists.length, 1);
    assert.equal(dists[0].accessId, 'ABCD2345EFGH');
    assert.equal(dists[0].passcode, '9102');
  });

  it('wires parseAccessSecret, buildAccessSecret, locked invites, and passcode input in PWA sources', () => {
    const syncJs = fs.readFileSync(path.join(ROOT, 'src', 'firebase-sync.js'), 'utf8');
    assert.match(syncJs, /export function parseAccessSecret\(/);
    assert.match(syncJs, /export function buildAccessSecret\(/);
    assert.match(syncJs, /access\/passcode-invalid/);
    assert.match(syncJs, /participant-pending-locked-invites-v1/);
    assert.match(syncJs, /window\._renderLockedInvites = renderLockedInvites/);
    assert.match(syncJs, /createOrJoinRoom\(db, uid, roomId, grantSecret\)/);

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="portal-locked-invites"'));
    assert.ok(html.includes('id="new-trip-passcode"'));

    const routerJs = fs.readFileSync(path.join(ROOT, 'src', 'viewer-router.js'), 'utf8');
    assert.match(routerJs, /hashParams\.get\('lock'\) === '1'/);
    assert.match(routerJs, /:LOCK/);
    assert.match(routerJs, /window\._renderLockedInvites\?\.\(\)/);
    assert.ok(routerJs.split(/\r?\n/).length < 350, `viewer-router.js must be < 350 lines (got ${routerJs.split(/\r?\n/).length})`);
  });

  it('persists verified Google email into userShelves with permission-denied fallback and matching firestore rule', () => {
    const syncJs = fs.readFileSync(path.join(ROOT, 'src', 'firebase-sync.js'), 'utf8');
    assert.match(syncJs, /hasValidEmail\s*\?\s*\{\s*\.\.\.baseShelf,\s*email:\s*cleanEmail\s*\}\s*:\s*baseShelf/);
    assert.match(syncJs, /hasValidEmail\s*&&\s*String\(err\?\.code\s*\|\|\s*''\)\.includes\('permission-denied'\)/);
    assert.match(syncJs, /await withTimeout\(setDoc\(shelfRef,\s*baseShelf,\s*\{\s*merge:\s*true\s*\}\),\s*7000\)/);

    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.match(rules, /function isValidUserShelf\(data\)[\s\S]*?hasOnlyAllowedFields\(\['items',\s*'nickname',\s*'email',\s*'updatedAt'\]\)/);
    assert.match(rules, /function isValidUserShelf\(data\)[\s\S]*?data\.email == request\.auth\.token\.email\.lower\(\)/);
  });

  it('accepts hardened v2 room in checkSuggestionScope and encodes passcode rooms with lock=1', async () => {
    const grantId = 'g'.repeat(64);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(grantId));
    const joinSecretHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    const ledgerToken = 'L'.repeat(43);
    const tripId = 'tripv2';
    const roomId = `${tripId}_${ledgerToken}`;
    const docs = new Map([
      [`rooms/${roomId}`, { status: 'active', tripId, accessIdHash: joinSecretHash, joinSecretHash }],
      [`adminDistributions/${roomId}`, { status: 'active', tripId, roomId, ledgerToken, grantId }],
      [`accessGrants/${grantId}`, { status: 'active', tripId, roomId, ledgerToken }],
      [`rooms/${roomId}/suggestions/s1`, { id: 's1', status: 'open' }],
    ]);
    const docFn = (_db, ...parts) => ({ path: parts.join('/') });
    const res = await changeSuggestionStatusTransaction({
      db: {},
      doc: docFn,
      runTransaction: async (_db, fn) => fn({
        get: async (ref) => ({ exists: () => docs.has(ref.path), data: () => docs.get(ref.path) }),
        set: (ref, data) => docs.set(ref.path, { ...(docs.get(ref.path) || {}), ...data }),
        update: (ref, data) => docs.set(ref.path, { ...(docs.get(ref.path) || {}), ...data }),
      }),
      roomId,
      tripId,
      roomRef: docFn({}, 'rooms', roomId),
      suggestionRef: docFn({}, 'rooms', roomId, 'suggestions', 's1'),
      expectedStatus: 'open',
      nextStatus: 'declined',
    });
    assert.equal(res.status, 'declined');

    const distUi = fs.readFileSync(path.join(ROOT, 'src', 'admin-distribution-ui.js'), 'utf8');
    const urlFnMatch = distUi.match(/^export function participantRegistrationUrl\(accessId\)[^\r\n]*$/m);
    assert.ok(urlFnMatch, 'participantRegistrationUrl exists');
    assert.match(urlFnMatch[0], /split\(':'\)/);
    assert.match(urlFnMatch[0], /&lock=1/);
    assert.doesNotMatch(urlFnMatch[0], /encodeURIComponent\(rawPin\)/);
  });
});
