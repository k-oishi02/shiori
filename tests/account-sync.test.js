import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeAccountState,
  resolveGoogleLinkAction,
  classifyGoogleAuthError,
  isInAppBrowser,
  mergeShelfAccessEntries,
  selectLatestActiveDistributions,
} from '../src/trip-store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALID_LEDGER_A = 'A'.repeat(43);
const VALID_LEDGER_B = 'B'.repeat(43);

describe('Google Account Upgrade & Multi-Device Shelf Sync', () => {
  it('normalizeAccountState handles null, anonymous, Google-linked, and admin users accurately', () => {
    const empty = normalizeAccountState(null, { isAdmin: true });
    assert.deepEqual(empty, {
      signedIn: false,
      isAnonymous: true,
      isGoogleLinked: false,
      isAdmin: false,
      uid: '',
      email: '',
      displayName: '',
      photoURL: '',
      providerIds: [],
    });

    const anon = normalizeAccountState({ uid: 'anon123', isAnonymous: true, providerData: [] }, { isAdmin: true });
    assert.equal(anon.signedIn, true);
    assert.equal(anon.isAnonymous, true);
    assert.equal(anon.isGoogleLinked, false);
    assert.equal(anon.isAdmin, false, 'Anonymous user must never be treated as admin');

    const google = normalizeAccountState(
      {
        uid: 'goog123',
        isAnonymous: false,
        email: 'user@example.com',
        displayName: '旅太郎',
        photoURL: 'https://example.com/p.png',
        providerData: [{ providerId: 'google.com' }],
      },
      { isAdmin: true },
    );
    assert.equal(google.signedIn, true);
    assert.equal(google.isAnonymous, false);
    assert.equal(google.isGoogleLinked, true);
    assert.equal(google.isAdmin, true);
    assert.equal(google.email, 'user@example.com');
    assert.deepEqual(google.providerIds, ['google.com']);
  });

  it('resolveGoogleLinkAction picks sign-in, link, or already-linked properly', () => {
    assert.equal(resolveGoogleLinkAction(null), 'sign-in');
    assert.equal(resolveGoogleLinkAction({ uid: 'a1', isAnonymous: true, providerData: [] }), 'link');
    assert.equal(
      resolveGoogleLinkAction({ uid: 'g1', isAnonymous: false, providerData: [{ providerId: 'google.com' }] }),
      'already-linked',
    );
    assert.equal(
      resolveGoogleLinkAction({ uid: 'g2', isAnonymous: true, providerData: [{ providerId: 'google.com' }] }),
      'already-linked',
    );
  });

  it('classifyGoogleAuthError classifies credential collision, popup block, cancel, and generic errors', () => {
    assert.equal(classifyGoogleAuthError({ code: 'auth/credential-already-in-use' }), 'fallback-credential');
    assert.equal(classifyGoogleAuthError({ code: 'auth/email-already-in-use' }), 'fallback-credential');
    assert.equal(classifyGoogleAuthError({ code: 'auth/popup-blocked' }), 'fallback-redirect');
    assert.equal(classifyGoogleAuthError({ code: 'auth/operation-not-supported-in-this-environment' }), 'fallback-redirect');
    assert.equal(classifyGoogleAuthError({ code: 'auth/popup-closed-by-user' }), 'cancelled');
    assert.equal(classifyGoogleAuthError({ code: 'auth/cancelled-popup-request' }), 'cancelled');
    assert.equal(classifyGoogleAuthError({ code: 'auth/network-request-failed' }), 'error');
  });

  it('mergeShelfAccessEntries merges remote entries, preserves local, validates fields, and prefers newer timestamps', () => {
    const localMap = {
      'trip-local': { accessId: 'ABCD2345EFGH', ledger: VALID_LEDGER_A, grantId: 'g1', updatedAtMs: 1000 },
      'trip-shared': { accessId: 'ABCD2345EFGH', ledger: VALID_LEDGER_A, grantId: 'g-old', updatedAtMs: 1000 },
      'trip-newer-local': { accessId: 'JKMN2345PQRS', ledger: VALID_LEDGER_B, grantId: 'g-loc', updatedAtMs: 5000 },
    };
    const remoteMap = {
      'trip-remote': { accessId: 'WXYZ23456789', ledgerToken: VALID_LEDGER_B, grantId: 'g-rem', sharedAt: '2026-12-20T00:00:00Z' },
      'trip-shared': { accessId: 'WXYZ23456789', ledgerToken: VALID_LEDGER_B, grantId: 'g-new', sharedAt: '2026-12-20T01:00:00Z' },
      'trip-newer-local': { accessId: 'ABCD2345EFGH', ledgerToken: VALID_LEDGER_A, grantId: 'g-stale', updatedAtMs: 2000 },
      'bad/id': { accessId: 'WXYZ23456789', ledgerToken: VALID_LEDGER_B },
      'trip-bad-access': { accessId: 'SHORT', ledgerToken: VALID_LEDGER_B },
      'trip-bad-ledger': { accessId: 'WXYZ23456789', ledgerToken: 'too-short' },
      __proto__: { accessId: 'WXYZ23456789', ledgerToken: VALID_LEDGER_B },
    };

    const res = mergeShelfAccessEntries(localMap, remoteMap);
    assert.equal(res.changed, true);
    assert.deepEqual(res.addedTripIds, ['trip-remote']);
    assert.ok(res.merged['trip-local'], 'local trip must be preserved');
    assert.ok(res.merged['trip-remote'], 'valid remote trip must be added');
    assert.equal(res.merged['trip-shared'].accessId, 'WXYZ23456789', 'newer remote credentials win');
    assert.equal(res.merged['trip-newer-local'].accessId, 'JKMN2345PQRS', 'newer local credentials stay');
    assert.equal(res.merged['bad/id'], undefined);
    assert.equal(res.merged['trip-bad-access'], undefined);
    assert.equal(res.merged['trip-bad-ledger'], undefined);
  });

  it('selectLatestActiveDistributions filters inactive/incomplete items and keeps newest active per tripId', () => {
    const dists = [
      { status: 'revoked', tripId: '20261219', accessId: 'ABCD2345EFGH', ledgerToken: VALID_LEDGER_A, grantId: 'g0', updatedAt: { seconds: 999 } },
      { status: 'active', tripId: '20261219', accessId: 'ABCD2345EFGH', ledgerToken: VALID_LEDGER_A, grantId: 'g1', createdAt: { seconds: 100 } },
      { status: 'active', tripId: '20261219', accessId: 'WXYZ23456789', ledgerToken: VALID_LEDGER_B, grantId: 'g2', updatedAt: { seconds: 250 } },
      { status: 'active', tripId: '20261130', accessId: 'JKMN2345PQRS', ledgerToken: VALID_LEDGER_A, grantId: 'g3', createdAt: { seconds: 200 } },
      { status: 'active', tripId: 'incomplete', accessId: 'JKMN2345PQRS', ledgerToken: VALID_LEDGER_A, grantId: '' },
    ];
    const selected = selectLatestActiveDistributions(dists);
    assert.equal(selected.length, 2);
    const t19 = selected.find(x => x.tripId === '20261219');
    const t30 = selected.find(x => x.tripId === '20261130');
    assert.equal(t19?.grantId, 'g2');
    assert.equal(t19?.accessId, 'WXYZ23456789');
    assert.equal(t30?.grantId, 'g3');
  });

  it('enforces auth-session preservation in firebase-sync.js and account sync hooks in index.html', () => {
    const syncJs = fs.readFileSync(path.join(ROOT, 'src', 'firebase-sync.js'), 'utf8');
    assert.match(syncJs, /async function ensureAuthenticatedUser\(auth\)/, 'must define ensureAuthenticatedUser');
    assert.match(syncJs, /auth\.authStateReady/, 'must await auth.authStateReady() before falling back to anonymous');
    assert.match(syncJs, /if \(auth\.currentUser\) return auth\.currentUser;/, 'must reuse existing signed-in user');
    for (const sym of ['GoogleAuthProvider', 'linkWithPopup', 'signInWithCredential', 'onAuthStateChanged']) {
      assert.ok(syncJs.includes(sym), `firebase-sync.js must import/use ${sym}`);
    }
    const initSyncSection = syncJs.match(/export async function initSyncEngine[\s\S]*?const \{ roomRef \}/)?.[0] || '';
    assert.doesNotMatch(initSyncSection, /await signInAnonymously\(auth\)/, 'initSyncEngine must NOT unconditionally call signInAnonymously');

    assert.match(syncJs, /export async function inboxGrantIdForEmail/, 'must export inboxGrantIdForEmail');
    assert.match(syncJs, /shiori-email-inbox-v1:/, 'must derive deterministic email inbox doc IDs');
    assert.match(syncJs, /userEmailInboxes/, 'must support strict verified-email userEmailInboxes collection');
    assert.match(syncJs, /redeemInboxDoc\(db, emailInboxId, addedSet, 'accessGrants'\)/, 'must keep legacy hashed email inbox fallback');

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="portal-account-bar"'), 'index.html must include #portal-account-bar');
    assert.ok(html.includes('id="btn-portal-google-sync"'), 'index.html must include #btn-portal-google-sync');
    assert.ok(html.includes('id="btn-welcome-google-login"'), 'index.html must include #btn-welcome-google-login');
    assert.ok(html.includes('id="welcome-status"'), 'index.html must include #welcome-status');

    assert.match(syncJs, /function withTimeout\(/, 'must define withTimeout');
    assert.match(syncJs, /auth\/in-app-browser/, 'must detect in-app browsers');
    assert.match(syncJs, /auth\/popup-timeout/, 'must timeout stalled Google popups');
    assert.match(syncJs, /let inboxSyncUid = '';/, 'must track inboxSyncUid to prevent stale anonymous sync reuse');
    assert.match(syncJs, /needsEmailSync/, 'must backfill verified email for existing Google users');
    assert.match(syncJs, /writePendingLockedInvites\(\{\}\)/, 'must clear locked invites on sign-out');
    assert.match(syncJs, /grantSnapshot = await withTimeout\(getDoc\(doc\(db, 'accessGrants', grantId\)\), 10000, 'access\/timeout'\)/, 'must timeout access grant reads');
    assert.match(syncJs, /Googleログインを完了できませんでした/, 'must surface redirect auth errors');
    const linkFnSection = syncJs.match(/export async function linkOrSignInWithGoogle[\s\S]*?export async function signOutGoogleAccount/)?.[0] || '';
    assert.doesNotMatch(linkFnSection, /await auth\.authStateReady\(\)/, 'linkOrSignInWithGoogle must NOT await authStateReady before popup');

    const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.match(swJs, /fetch\(event\.request,\s*\{\s*cache:\s*'no-cache'\s*\}\)/, 'sw.js must revalidate web assets with no-cache');
  });

  it('isInAppBrowser detects embedded WebViews without flagging standard Safari/Chrome', () => {
    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Line/14.0.0'), true);
    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) GSA/320.0'), true);
    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 310.0'), true);
    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) [FBAN/FBIOS;FBAV/450.0]'), true);
    assert.equal(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36'), true);

    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), false);
    assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1'), false);
    assert.equal(isInAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'), false);
  });
});
