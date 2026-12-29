
import { initializeApp, getApp, getApps } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js';
import {
    getAuth,
    signInAnonymously,
    GoogleAuthProvider,
    linkWithPopup,
    linkWithRedirect,
    signInWithPopup,
    signInWithRedirect,
    signInWithCredential,
    getRedirectResult,
    signOut,
    onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js';
import {
    collection,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    serverTimestamp,
    setDoc,
    updateDoc,
    writeBatch,
    runTransaction,
    query,
    orderBy,
    limit,
    startAfter,
    documentId,
    FieldPath,
    deleteField,
    getDocFromServer,
    getDocsFromServer,
    initializeFirestore,
    getFirestore,
    persistentLocalCache,
    persistentMultipleTabManager
} from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js';
import { createSuggestionSyncService } from './suggestion-sync.js';
import {
    normalizeAccountState,
    resolveGoogleLinkAction,
    classifyGoogleAuthError,
    mergeShelfAccessEntries,
    selectLatestActiveDistributions
} from './trip-store.js';
import {
    enqueueOfflineExpense,
    getOfflineExpensesQueue,
    getPendingExpenses,
    isExpensePendingSync,
    getPendingQueueCount,
    updateQueuedExpenseStatus,
    clearSyncedExpenses,
    clearAllQueuedExpenses,
    mergeWithOfflineQueue,
    drainOfflineExpenseQueue
} from './offline-expense-queue.js';

if (typeof window !== 'undefined') {
    window.shioriEnqueueOfflineExpense = enqueueOfflineExpense;
    window.shioriGetPendingExpenses = getPendingExpenses;
    window.shioriIsExpensePendingSync = isExpensePendingSync;
    window.shioriGetPendingQueueCount = getPendingQueueCount;
    window.shioriDrainOfflineExpenseQueue = drainOfflineExpenseQueue;
    window.shioriMergeWithOfflineQueue = mergeWithOfflineQueue;
}

const firebaseConfig = {
    apiKey: 'AIzaSyCOh5MtRbplm-46FETshOQAGHqyQ4fD4tA',
    authDomain: 'shikoku-drive.firebaseapp.com',
    projectId: 'shikoku-drive',
    storageBucket: 'shikoku-drive.firebasestorage.app',
    messagingSenderId: '100077385758',
    appId: '1:100077385758:web:dd63588317da1edc9b560f',
    measurementId: 'G-VV9YHYW85C'
};

let EXPENSE_KEY = 'shiori-expenses-local-v2';
const pendingActions = [];
let syncContext = null;
let suggestionSyncService = null;
let unsubscribeRoom = null;
let unsubscribeExpenses = null;
let unsubscribeParticipants = null;
let participantHeartbeat = null;
let syncRunId = 0;
const PARTICIPANT_ACTIVE_MS = 5 * 60 * 1000;
const TRIP_ACCESS_KEY = 'participant-trip-access-v1';
const PENDING_LOCKED_INVITES_KEY = 'participant-pending-locked-invites-v1';
const REVOKED_ROOMS_KEY = 'shiori-revoked-rooms-v1';
const ACCESS_ID_PATTERN = /^[A-Z2-9]{12}$/;

function roomScopeKey(tripId, ledgerToken) {
    return `${String(tripId || '')}:${String(ledgerToken || '')}`;
}

function readRevokedRooms() {
    try {
        if (typeof localStorage === 'undefined') return {};
        const parsed = JSON.parse(localStorage.getItem(REVOKED_ROOMS_KEY) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
}

function markRoomRevoked(tripId, ledgerToken) {
    const key = roomScopeKey(tripId, ledgerToken);
    if (!tripId || !ledgerToken) return;
    const map = readRevokedRooms();
    map[key] = true;
    try { localStorage.setItem(REVOKED_ROOMS_KEY, JSON.stringify(map)); } catch {}
    try {
        const expKey = `expenses-${tripId}-${ledgerToken}-v2`;
        localStorage.removeItem(expKey);
    } catch {}
}

function clearRoomRevoked(tripId, ledgerToken) {
    const key = roomScopeKey(tripId, ledgerToken);
    const map = readRevokedRooms();
    if (map[key]) {
        delete map[key];
        try { localStorage.setItem(REVOKED_ROOMS_KEY, JSON.stringify(map)); } catch {}
    }
}

function isRoomRevoked(tripId, ledgerToken) {
    if (!tripId || !ledgerToken) return false;
    return readRevokedRooms()[roomScopeKey(tripId, ledgerToken)] === true;
}

if (typeof window !== 'undefined') {
    window.shioriIsRoomRevoked = isRoomRevoked;
}

function teardownRoomListeners(ctx = null) {
    if (ctx && syncContext && syncContext !== ctx) return;
    syncContext = null;
    if (unsubscribeRoom) { unsubscribeRoom(); unsubscribeRoom = null; }
    if (unsubscribeExpenses) { unsubscribeExpenses(); unsubscribeExpenses = null; }
    if (unsubscribeParticipants) { unsubscribeParticipants(); unsubscribeParticipants = null; }
    if (participantHeartbeat) { window.clearInterval(participantHeartbeat); participantHeartbeat = null; }
    if (suggestionSyncService) {
        suggestionSyncService.destroy();
        suggestionSyncService = null;
    }
    window.suggestionSyncService = null;
    window.expensePayerAliases = {};
    window.liveTripMembers = null;
    window.refreshLiveParticipants = null;
}

function publishLedgerAccess(uid = '', live = false, reason = '') {
    const access = { uid: String(uid || ''), isAdmin: false, live: live === true, reason: String(reason || '') };
    window.currentLedgerAccess = access;
    window.dispatchEvent(new CustomEvent('shiori-ledger-access', { detail: access }));
}

publishLedgerAccess();
window.expensePayerAliases = {};

function normalizeAccessId(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizePasscode(value) {
    return String(value || '').trim().replace(/\s+/g, '').replace(/:/g, '').slice(0, 16);
}

export function parseAccessSecret(raw) {
    const str = String(raw || '').trim();
    const sep = str.indexOf(':');
    if (sep < 0) return { accessId: normalizeAccessId(str), passcode: '' };
    return {
        accessId: normalizeAccessId(str.slice(0, sep)),
        passcode: normalizePasscode(str.slice(sep + 1))
    };
}

export function buildAccessSecret(accessId, passcode = '') {
    const code = normalizeAccessId(accessId);
    const pin = normalizePasscode(passcode);
    return pin ? `${code}:${pin}` : code;
}

function escapeLockedText(value) {
    return String(value || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function readPendingLockedInvites() {
    try {
        if (typeof localStorage === 'undefined') return {};
        const parsed = JSON.parse(localStorage.getItem(PENDING_LOCKED_INVITES_KEY) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function writePendingLockedInvites(map) {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(PENDING_LOCKED_INVITES_KEY, JSON.stringify(map || {}));
    } catch {}
}

function clearPendingLockedInvite(tripId) {
    if (!tripId) return;
    const invites = readPendingLockedInvites();
    if (invites[tripId]) {
        delete invites[tripId];
        writePendingLockedInvites(invites);
    }
}

export function renderLockedInvites() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('portal-locked-invites');
    if (!el) return;
    const storedAccess = readAllStoredTripAccess();
    const invites = Object.values(readPendingLockedInvites())
        .filter(item => item && typeof item === 'object' && item.tripId && ACCESS_ID_PATTERN.test(normalizeAccessId(item.accessId)))
        .filter(item => !storedAccess[item.tripId]);
    if (!invites.length) {
        el.innerHTML = '';
        el.hidden = true;
        return;
    }
    el.hidden = false;
    el.innerHTML = invites.map(item => {
        const title = escapeLockedText(item.title || item.label || `旅程 ID: ${item.tripId}`);
        const label = escapeLockedText(item.label || 'パスコード保護の共有');
        const code = escapeLockedText(normalizeAccessId(item.accessId));
        return `<div class="portal-locked-card"><div class="portal-locked-meta"><span class="portal-locked-badge">🔒 招待が届いています</span><strong>${title}</strong><small>${label}・閲覧にはパスコードが必要です</small></div><button type="button" class="j-btn primary portal-locked-btn" data-locked-code="${code}">パスコードを入力</button></div>`;
    }).join('');
    el.querySelectorAll('[data-locked-code]').forEach(btn => {
        btn.addEventListener('click', () => {
            const code = btn.getAttribute('data-locked-code') || '';
            window.showAddTripInput?.();
            const idInput = document.getElementById('new-trip-id');
            const pinInput = document.getElementById('new-trip-passcode');
            const errEl = document.getElementById('add-trip-error');
            if (idInput) idInput.value = code;
            if (errEl) {
                errEl.textContent = 'このしおりはパスコードで保護されています。パスコードを入力してください。';
                errEl.style.display = 'block';
                errEl.hidden = false;
            }
            if (pinInput) pinInput.focus();
        });
    });
}

function storedAccessForTrip(tripId) {
    try {
        const stored = JSON.parse(localStorage.getItem(TRIP_ACCESS_KEY) || '{}')?.[tripId];
        return stored && typeof stored === 'object' ? stored : null;
    } catch (error) {
        return null;
    }
}

function accessError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function withTimeout(promise, ms, code = 'sync/timeout') {
    let timerId;
    const timeout = new Promise((_, reject) => {
        timerId = setTimeout(() => reject(accessError(code, `Operation timed out after ${ms}ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timerId !== undefined) clearTimeout(timerId);
    });
}

function isInAppBrowser(ua = '') {
    return /\b(Line\/|FBAN|FBAV|Instagram|MicroMessenger|Twitter|GSA\/)\b|; wv\)/i.test(String(ua || ''));
}

async function sha256(value) {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
}

function ensureRoomParameters(tripId) {
    const stored = storedAccessForTrip(tripId);
    const ledgerToken = String(stored?.ledger || "");
    const parsed = parseAccessSecret(stored?.accessId);
    const accessId = parsed.accessId;
    const passcode = normalizePasscode(stored?.passcode || parsed.passcode);
    const validLedger = /^[A-Za-z0-9_-]{43}$/.test(ledgerToken);
    if (!validLedger || !ACCESS_ID_PATTERN.test(accessId)) return null;
    const grantSecret = buildAccessSecret(accessId, passcode);
    return { roomId: `${tripId}_${ledgerToken}`, accessId, passcode, grantSecret, ledgerToken };
}

function setSyncUi(mode, title, message) {
    const badge = document.getElementById('sync-badge');
    const titleEl = document.getElementById('sync-title');
    const status = document.getElementById('sync-status');
    const note = document.getElementById('sync-note');
    const members = document.getElementById('hero-participants');
    const expenseSubmit = document.querySelector('#expense-form .expense-submit');
    if (badge) {
        badge.classList.toggle('live', mode === 'live');
        badge.classList.toggle('error', mode === 'error');
        badge.classList.toggle('local', mode === 'local');
        badge.textContent = mode === 'live' ? '同期中' : mode === 'error' ? '要確認' : mode === 'local' ? '端末のみ' : '接続中';
    }
    if (titleEl) titleEl.textContent = title;
    if (status) status.textContent = message;
    if (note) note.hidden = mode !== 'live';
    if (members && mode !== 'live') {
        members.textContent = mode === 'error'
            ? '参加メンバー: 同期なし'
            : mode === 'local'
                ? '参加メンバー: この端末のみ'
                : '参加メンバー: 接続中…';
    }
    if (expenseSubmit) {
        if (mode === 'live') {
            expenseSubmit.textContent = '立替を登録して共有';
            expenseSubmit.disabled = false;
            expenseSubmit.dataset.syncMode = 'live';
        } else if (mode === 'error') {
            expenseSubmit.textContent = '共有停止中（登録できません）';
            expenseSubmit.disabled = true;
            expenseSubmit.dataset.syncMode = 'error';
        } else {
            expenseSubmit.textContent = 'この端末に保存（通信復帰後に自動共有）';
            expenseSubmit.disabled = false;
            expenseSubmit.dataset.syncMode = 'offline';
        }
    }
}

function renderLiveSyncState() {
    if (!syncContext?.roomReady || !syncContext?.participantsReady
        || !syncContext.roomVerified || !syncContext.participantsVerified
        || !Array.isArray(syncContext.verifiedExpenses) || !navigator.onLine) return;
    clearRoomRevoked(syncContext.tripId, syncContext.ledgerToken);
    publishLedgerAccess(syncContext.uid, true);
    if (Array.isArray(syncContext.verifiedExpenses)) emitRemoteExpenses(syncContext.verifiedExpenses);
    flushOfflineExpensesQueue().catch(() => {});
    const deviceCount = Number(syncContext.memberCount || 0);
    const peopleCount = Number(syncContext.logicalMemberCount ?? deviceCount);
    const capacity = Math.max(deviceCount, Number(syncContext.capacity || 2));
    setSyncUi('live', '\u53c2\u52a0\u8005\u3068\u3057\u3066\u63a5\u7d9a\u6e08\u307f', `${peopleCount}\u540d\uff08${deviceCount}/${capacity}\u7aef\u672b\uff09\u304c\u767b\u9332\u6e08\u307f\u3002\u8ffd\u52a0\u30fb\u524a\u9664\u306f\u81ea\u52d5\u540c\u671f\u3055\u308c\u307e\u3059\u3002`);
    const roomFull = deviceCount >= capacity;
    const note = document.getElementById('sync-note');
    if (note) {
        note.textContent = roomFull
            ? `端末枠${capacity}台が埋まっています。入力内容は全員へ自動反映されます。`
            : `あと${capacity - deviceCount}台の端末を登録できます。管理者の登録リンク、または同じ配布IDを使用してください。`;
    }
}

function setIdentityControlLocked(locked) {
    const deviceOwner = document.getElementById('device-owner');
    if (!deviceOwner) return;
    deviceOwner.disabled = locked;
    deviceOwner.title = locked ? '配布ルームの参加順から自動設定されています' : '';
}

function readCachedExpenses() {
    try {
        const parsed = JSON.parse(localStorage.getItem(EXPENSE_KEY) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function cleanExpense(expense) {
    const note = [expense.note, expense.comment].map(value => String(value || '').trim()).filter(Boolean).join(' — ').slice(0, 120);
    const participantIds = Array.from(new Set((Array.isArray(expense.participantIds) ? expense.participantIds : [])
        .map(value => String(value || '').slice(0, 128)).filter(Boolean))).slice(0, 50);
    const splitMode = expense.splitMode === 'selected' ? 'selected' : 'equal';
    return {
        id: String(expense.id || '').slice(0, 120),
        amount: Math.max(0, Math.round(Number(expense.amount) || 0)),
        payer: String(expense.payer || '').slice(0, 128),
        category: String(expense.category || 'その他').slice(0, 20),
        note,
        createdAt: String(expense.createdAt || new Date().toISOString()).slice(0, 40),
        creatorUid: String(expense.creatorUid || '').slice(0, 128),
        splitMode,
        participantIds: splitMode === 'equal' ? [] : participantIds,
        pendingSync: expense.pendingSync === true || expense.syncStatus === 'pending' || expense.synced === false
    };
}

function expenseForCurrentRoom(expense) {
    const cleaned = cleanExpense(expense);
    const memberIds = Array.isArray(syncContext?.memberIds) ? syncContext.memberIds : [];
    const payerAlias = window.expensePayerAliases?.[cleaned.payer];
    if (payerAlias) cleaned.payer = payerAlias;
    if (!memberIds.includes(cleaned.payer)) {
        cleaned.payer = window.expensePayerAliases?.[syncContext?.uid]
            || syncContext?.uid
            || memberIds[0]
            || '';
    }
    cleaned.participantIds = cleaned.participantIds
        .map(id => {
            if (id === 'local') return window.expensePayerAliases?.[syncContext?.uid] || syncContext?.uid || id;
            return window.expensePayerAliases?.[id] || id;
        })
        .filter((id, index, values) => memberIds.includes(id) && values.indexOf(id) === index);
    if (cleaned.splitMode !== 'equal' && !cleaned.participantIds.length) cleaned.splitMode = 'equal';
    const { pendingSync, ...payload } = cleaned;
    const isPendingUpload = Boolean(pendingSync || cleaned.syncStatus === 'pending' || !cleaned.creatorUid || cleaned.creatorUid === 'local-user');
    return { ...payload, creatorUid: isPendingUpload ? (syncContext?.uid || '') : cleaned.creatorUid };
}

function validExpenseForSync(expense) {
    return Boolean(
        expense &&
        expense.id &&
        !String(expense.id).includes('/') &&
        String(expense.id).length <= 120 &&
        Number.isInteger(expense.amount) &&
        expense.amount > 0 &&
        expense.amount < 10000000
    );
}

function emitRemoteExpenses(expenses) {
    window.dispatchEvent(new CustomEvent('shiori-expenses-remote', { detail: expenses }));
}

async function persistAction(action, queueWhenUnavailable = true) {
    const actionTripId = String(action?.tripId || window.currentTripId || '');
    const actionLedgerToken = String(action?.ledgerToken || '');
    const sameRoom = syncContext
        && syncContext.tripId === actionTripId
        && syncContext.ledgerToken === actionLedgerToken;
    if (!sameRoom) {
        if (queueWhenUnavailable
            && actionTripId === String(window.currentTripId || '')
            && /^[A-Za-z0-9_-]{43}$/.test(actionLedgerToken)) {
            pendingActions.push({ ...action, tripId: actionTripId, ledgerToken: actionLedgerToken });
        }
        if (action?.type === 'upsert' && action?.expense) {
            enqueueOfflineExpense({
                ...action.expense,
                tripId: actionTripId,
                ledgerToken: actionLedgerToken
            });
        }
        return false;
    }

    const { expensesCollection, uid } = syncContext;
    if (action.type === 'upsert' && action.expense && (!syncContext.participantsReady || !syncContext.roomReady)) {
        if (queueWhenUnavailable) pendingActions.push({ ...action, tripId: actionTripId, ledgerToken: actionLedgerToken });
        enqueueOfflineExpense({
            ...action.expense,
            tripId: actionTripId,
            ledgerToken: actionLedgerToken
        });
        return false;
    }
    if (action.type === 'upsert' && action.expense) {
        const localExpense = cleanExpense(action.expense);
        const isPendingLocal = Boolean(localExpense.pendingSync || localExpense.syncStatus === 'pending' || localExpense.creatorUid === 'local-user');
        if (localExpense.creatorUid && localExpense.creatorUid !== uid && !isPendingLocal) return true;
        const expense = expenseForCurrentRoom(action.expense);
        if (!localExpense.creatorUid && !localExpense.pendingSync && expense.payer !== uid) return true;
        if (!validExpenseForSync(expense)) return true;
        await setDoc(doc(expensesCollection, expense.id), expense);
    } else if (action.type === 'remove' && action.id && !String(action.id).includes('/')) {
        await deleteDoc(doc(expensesCollection, String(action.id)));
    }
    return true;
}

async function flushPendingActions(tripId, ledgerToken) {
    const queued = pendingActions.splice(0, pendingActions.length);
    const retry = [];
    for (const action of queued) {
        if (action.tripId !== tripId || action.ledgerToken !== ledgerToken) {
            retry.push(action);
            continue;
        }
        try {
            const persisted = await persistAction(action, false);
            if (!persisted) retry.push(action);
        } catch (error) {
            retry.push(action);
        }
    }
    pendingActions.push(...retry);
    await flushOfflineExpensesQueue();
}

export async function flushOfflineExpensesQueue() {
    const ctx = syncContext;
    const runId = syncRunId;
    if (
        !ctx?.expensesCollection ||
        !ctx.roomReady ||
        !ctx.participantsReady ||
        !ctx.roomVerified ||
        !ctx.participantsVerified ||
        !navigator.onLine
    ) return;
    const result = await drainOfflineExpenseQueue({
        tripId: ctx.tripId,
        ledgerToken: ctx.ledgerToken,
        syncHandler: async (item) => {
            if (runId !== syncRunId || syncContext !== ctx) return false;
            if (item?.ledgerToken && item.ledgerToken !== ctx.ledgerToken) return false;
            const expense = expenseForCurrentRoom(item);
            if (!validExpenseForSync(expense)) return false;
            await setDoc(doc(ctx.expensesCollection, expense.id), expense);
            return true;
        },
        onProgress: ({ remaining }) => {
            window.tripStore?.setSlice('syncState', {
                mode: 'syncing',
                status: 'draining',
                pendingCount: remaining
            });
        }
    });
    if (runId !== syncRunId || syncContext !== ctx) return;
    const pendingCount = getPendingQueueCount(ctx.tripId, ctx.ledgerToken);
    if (!result?.offline && !result?.skipped && (result?.failedCount || 0) === 0 && pendingCount === 0) {
        window.tripStore?.setSlice('syncState', { mode: 'live', status: 'ready', pendingCount: 0 });
    } else {
        window.tripStore?.setSlice('syncState', {
            mode: result?.offline ? 'offline' : 'error',
            status: result?.offline ? 'offline' : 'pending',
            pendingCount
        });
    }
    if (typeof window.recalculateExpenses === 'function') window.recalculateExpenses();
}

if (typeof window !== 'undefined') {
    window.addEventListener('shiori-trigger-queue-drain', () => {
        flushOfflineExpensesQueue().catch(() => {});
    });
}

window.addEventListener('shiori-expense-action', event => {
    const tripId = String(window.currentTripId || '');
    if (!tripId) return;
    const stored = storedAccessForTrip(tripId);
    const ledgerToken = syncContext?.tripId === tripId
        ? String(syncContext.ledgerToken || '')
        : String(stored?.ledger || '');
    const action = {
        ...(event.detail || {}),
        tripId,
        ledgerToken
    };
    const ctxAtDispatch = syncContext;
    const targetExpKey = `expenses-${tripId}-${ledgerToken || 'local'}-v2`;
    persistAction(action).catch(err => {
        const code = String(err?.code || '');
        const isRevoked = /permission-denied|unauthenticated/.test(code);
        const isStillActiveRoom = Boolean(
            syncContext === ctxAtDispatch &&
            String(window.currentTripId || '') === tripId &&
            (!ledgerToken || syncContext?.ledgerToken === ledgerToken)
        );
        if (isRevoked) {
            markRoomRevoked(tripId, ledgerToken);
            if (action.type === 'upsert' && action.expense?.id && typeof window.shioriReadRawOfflineQueue === 'function' && typeof window.shioriWriteRawOfflineQueue === 'function') {
                window.shioriWriteRawOfflineQueue(
                    window.shioriReadRawOfflineQueue().filter(item => !(item?.id === action.expense.id && item?.tripId === tripId && (!ledgerToken || item?.ledgerToken === ledgerToken)))
                );
            }
            if (isStillActiveRoom) {
                teardownRoomListeners(ctxAtDispatch);
                publishLedgerAccess('', false, 'revoked');
                setIdentityControlLocked(false);
                setSyncUi('error', '配布ルームが停止されました', '管理者から新しい登録リンクを受け取ってください。');
                if (action.type === 'remove' && typeof window.alert === 'function') {
                    window.alert('共有ルームが停止されたため削除できませんでした。');
                }
            }
            return;
        }
        if (action.type === 'upsert' && action.expense) {
            enqueueOfflineExpense({
                ...action.expense,
                tripId,
                ledgerToken
            });
            try {
                const parsed = JSON.parse(localStorage.getItem(targetExpKey) || '[]');
                const items = Array.isArray(parsed) ? parsed : [];
                const idx = items.findIndex(item => item?.id === action.expense.id);
                if (idx >= 0) {
                    items[idx] = { ...items[idx], pendingSync: true, syncStatus: 'pending' };
                } else {
                    items.unshift({ ...action.expense, pendingSync: true, syncStatus: 'pending' });
                }
                localStorage.setItem(targetExpKey, JSON.stringify(items));
            } catch {}
            if (isStillActiveRoom) window.recalculateExpenses?.();
        } else if (action.type === 'remove' && action.id && isStillActiveRoom) {
            if (typeof window.alert === 'function') {
                window.alert('削除を同期できませんでした。通信状態を確認してください。共有台帳の内容を復元します。');
            }
            if (ctxAtDispatch && Array.isArray(ctxAtDispatch.verifiedExpenses)) {
                emitRemoteExpenses(ctxAtDispatch.verifiedExpenses);
            } else {
                window.recalculateExpenses?.();
            }
        }
        if (isStillActiveRoom) {
            setSyncUi('local', '端末に保存しました', '通信状態を確認してください。入力内容はこの端末に残り、復帰後に自動共有されます。');
        }
    });
});

async function createOrJoinRoom(db, uid, roomId, accessId) {
    const roomRef = doc(db, "rooms", roomId);
    const proofHash = await sha256(accessId);
    try {
        const currentRoom = await getDoc(roomRef);
        if (currentRoom.exists()) {
            const members = currentRoom.data().members || {};
            if (members[uid]) return { roomRef };
        }
    } catch (readError) {
        // Non-members cannot read a room before proving the distribution ID.
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { roomRef };
    try {
        const batch = writeBatch(db);
        batch.set(doc(roomRef, 'joinProofs', uid), {
            proof: proofHash,
            updatedAt: serverTimestamp()
        });
        batch.update(roomRef, {
            [`members.${uid}`]: true,
            joined: true,
            updatedAt: serverTimestamp()
        });
        await withTimeout(batch.commit(), 5000, 'access/timeout');
        return { roomRef };
    } catch (v2Err) {
        if (!String(v2Err?.code || '').includes('permission-denied')) throw v2Err;
        try {
            const checkSnap = await getDoc(roomRef);
            if (checkSnap.exists() && checkSnap.data()?.status === 'active' && checkSnap.data()?.members?.[uid] === true) {
                return { roomRef };
            }
        } catch {}
    }
    try {
        await withTimeout(updateDoc(roomRef, {
            [`members.${uid}`]: true,
            joined: true,
            joinProof: proofHash,
            updatedAt: serverTimestamp()
        }), 5000, 'access/timeout');
    } catch (joinErr) {
        if (String(joinErr?.code || '').includes('permission-denied')) {
            try {
                const checkSnap = await getDoc(roomRef);
                if (checkSnap.exists() && checkSnap.data()?.status === 'active' && checkSnap.data()?.members?.[uid] === true) {
                    return { roomRef };
                }
            } catch {}
        }
        throw joinErr;
    }
    return { roomRef };
}

export async function redeemAccessId(value, passcodeInput = '') {
    const parsed = parseAccessSecret(value);
    const accessId = parsed.accessId;
    const effectivePasscode = normalizePasscode(passcodeInput || parsed.passcode);
    if (!ACCESS_ID_PATTERN.test(accessId)) throw accessError('access/invalid', 'Invalid access ID');
    const grantSecret = buildAccessSecret(accessId, effectivePasscode);
    const grantId = await sha256(grantSecret);
    const db = await withTimeout(getDbInstance(), 8000, 'access/timeout');
    if (!db) throw accessError('access/unavailable', 'Access service unavailable');
    const auth = getAuth();
    const uid = auth.currentUser?.uid;
    if (!uid) throw accessError('access/unavailable', 'Anonymous authentication failed');
    let grantSnapshot;
    try {
        grantSnapshot = await withTimeout(getDoc(doc(db, 'accessGrants', grantId)), 10000, 'access/timeout');
    } catch (error) {
        if (String(error?.code || '').includes('permission-denied')) {
            throw effectivePasscode
                ? accessError('access/passcode-invalid', 'Invalid passcode')
                : accessError('access/invalid', 'Access ID not found or revoked');
        }
        throw error;
    }
    if (!grantSnapshot.exists()) {
        throw effectivePasscode
            ? accessError('access/passcode-invalid', 'Invalid passcode')
            : accessError('access/invalid', 'Access ID not found');
    }
    const grant = grantSnapshot.data();
    if (grant.status !== 'active') throw accessError('access/revoked', 'Access ID revoked');
    if (!grant.tripId || !grant.roomId || !grant.ledgerToken || !grant.payloadJson) throw accessError('access/invalid', 'Access grant incomplete');
    let trip;
    try { trip = JSON.parse(grant.payloadJson); } catch (error) { throw accessError('access/invalid', 'Trip payload invalid'); }
    if (trip?.tripId !== grant.tripId || !trip?.days || typeof trip.days !== 'object' || Array.isArray(trip.days)) throw accessError('access/invalid', 'Trip payload mismatch');
    try {
        await withTimeout(createOrJoinRoom(db, uid, grant.roomId, grantSecret), 11000, 'access/timeout');
    } catch (error) {
        if (String(error?.code || '').includes('permission-denied')) throw accessError('access/full', 'Room is full or inactive');
        throw error;
    }
    clearRoomRevoked(grant.tripId, grant.ledgerToken);
    clearPendingLockedInvite(grant.tripId);
    renderLockedInvites();
    await withTimeout(registerParticipantPresence(db, grant.roomId, uid), 5000, 'access/timeout').catch(() => {});
    const currentUser = auth.currentUser;
    if (currentUser && !currentUser.isAnonymous && typeof window !== 'undefined') {
        window.setTimeout(() => {
            checkIsAdminUser(db, currentUser.uid).then(isAdmin => pushLocalShelfToCloud(db, currentUser, isAdmin)).catch(() => {});
        }, 0);
    }
    return {
        tripId: grant.tripId,
        ledgerToken: grant.ledgerToken,
        grantId,
        ...(effectivePasscode ? { passcode: effectivePasscode } : {}),
        trip
    };
}

export async function fetchManagedTripConfig(tripId, access) {
    const parsed = parseAccessSecret(access?.accessId);
    const accessId = parsed.accessId;
    const passcode = normalizePasscode(access?.passcode || parsed.passcode);
    if (!ACCESS_ID_PATTERN.test(accessId)) throw accessError("access/invalid", "Invalid saved access");
    const grantSecret = buildAccessSecret(accessId, passcode);
    const grantId = await sha256(grantSecret);
    if (access?.grantId && access.grantId !== grantId) throw accessError('access/invalid', 'Access grant mismatch');
    const db = await withTimeout(getDbInstance(), 8000, 'access/timeout');
    let grantSnapshot;
    try {
        grantSnapshot = await withTimeout(getDoc(doc(db, 'accessGrants', grantId)), 10000, 'access/timeout');
    } catch (error) {
        if (String(error?.code || '').includes('permission-denied')) throw accessError('access/revoked', 'Access ID revoked');
        throw error;
    }
    if (!grantSnapshot.exists()) throw accessError('access/invalid', 'Access ID not found');
    const grant = grantSnapshot.data();
    if (grant.status !== 'active') throw accessError('access/revoked', 'Access ID revoked');
    if (grant.tripId !== tripId || grant.ledgerToken !== access.ledger) throw accessError('access/invalid', 'Access grant does not match trip');
    try {
        const trip = JSON.parse(grant.payloadJson);
        if (trip?.tripId !== tripId || !trip?.days || typeof trip.days !== 'object' || Array.isArray(trip.days)) throw new Error('Trip payload mismatch');
        return trip;
    } catch (error) {
        throw accessError('access/invalid', 'Trip payload invalid');
    }
}

export async function initSyncEngine(tripId) {
    const currentRunId = ++syncRunId;
    syncContext = null;
    if (suggestionSyncService) {
        suggestionSyncService.destroy();
        suggestionSyncService = null;
    }
    window.suggestionSyncService = null;
    window.expensePayerAliases = {};
    window.liveTripMembers = null;
    window.refreshLiveParticipants = null;
    publishLedgerAccess();
    if (unsubscribeRoom) { unsubscribeRoom(); unsubscribeRoom = null; }
    if (unsubscribeExpenses) { unsubscribeExpenses(); unsubscribeExpenses = null; }
    if (unsubscribeParticipants) { unsubscribeParticipants(); unsubscribeParticipants = null; }
    if (participantHeartbeat) { window.clearInterval(participantHeartbeat); participantHeartbeat = null; }
    let activeLedgerToken = '';
    try {
        const roomParameters = ensureRoomParameters(tripId);
        if (!roomParameters) {
            setIdentityControlLocked(false);
            EXPENSE_KEY = `expenses-${tripId}-local-v2`;
            window.setExpenseStorageScope?.(tripId, null);
            setSyncUi('local', 'しおり未登録', 'しおり一覧の「＋ 招待リンク・パスコードでしおりを追加」から、管理者から届いた招待コードを入力してください。');
            return;
        }
        const { roomId, grantSecret, ledgerToken } = roomParameters;
        activeLedgerToken = ledgerToken;
        setSyncUi('connecting', '共有ルームへ接続中…', '参加権限とルーム状態を確認しています。');
        setIdentityControlLocked(true);
        EXPENSE_KEY = `expenses-${tripId}-${ledgerToken}-v2`;
        window.setExpenseStorageScope?.(tripId, ledgerToken);
        let app;
        if (getApps().length === 0) {
            app = initializeApp(firebaseConfig);
        } else {
            app = getApp();
        }
        const auth = getAuth(app);

        let db;
        try {
            db = initializeFirestore(app, {
                localCache: persistentLocalCache({
                    tabManager: persistentMultipleTabManager()
                })
            });
        } catch (e) {
            db = getFirestore(app);
        }
        const authedUser = await ensureAuthenticatedUser(auth);
        if (currentRunId !== syncRunId) return;
        const uid = authedUser?.uid;
        if (!uid) throw new Error('Authentication failed');

        let roomRef = doc(db, 'rooms', roomId);
        try {
            ({ roomRef } = await withTimeout(createOrJoinRoom(db, uid, roomId, grantSecret), 11000, 'access/timeout'));
        } catch (joinError) {
            if (String(joinError?.code || '').includes('permission-denied')) throw joinError;
        }
        if (currentRunId !== syncRunId) return;
        const expensesCollection = collection(roomRef, 'expenses');
        syncContext = {
            db,
            roomRef,
            expensesCollection,
            uid,
            tripId,
            ledgerToken,
            roomReady: false,
            participantsReady: false,
            roomVerified: false,
            participantsVerified: false,
            memberCount: 0,
            logicalMemberCount: null,
            capacity: 2,
            deviceOwnerInitialized: false,
            memberIds: [],
            roomMemberIds: [],
            verifiedExpenses: null
        };
        publishLedgerAccess(uid, false);

        // Register participant nickname in Firestore (non-blocking when offline so cached snapshots still render)
        const nickname = String(localStorage.getItem('user_nickname') || '名無し').trim().slice(0, 40) || '名無し';
        const deviceId = uid;
        const participantRef = doc(roomRef, 'participants', deviceId);
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            try {
                const existingParticipant = await withTimeout(getDoc(participantRef), 4000, 'access/timeout');
                await withTimeout(setDoc(participantRef, {
                    nickname: nickname,
                    lastActive: serverTimestamp(),
                    ...(existingParticipant.exists() ? {} : { joinedAt: serverTimestamp() })
                }, { merge: true }), 5000, 'access/timeout');
            } catch {
                // Continue attaching cached snapshots even when presence registration times out offline
            }
        }
        if (currentRunId !== syncRunId) return;
        participantHeartbeat = window.setInterval(() => {
            setDoc(participantRef, {
                nickname,
                lastActive: serverTimestamp()
            }, { merge: true }).catch(() => {});
        }, 60 * 1000);

        // Keep participant options derived only from current room members. This also
        // lets room.members changes immediately evict stale participant documents.
        let latestParticipantSnapshot = null;
        const refreshParticipants = () => {
            if (currentRunId !== syncRunId || !syncContext || !latestParticipantSnapshot) return;
            const allowedMemberIds = syncContext.roomReady ? new Set(syncContext.roomMemberIds) : null;
            const allParticipants = latestParticipantSnapshot.docs
                .map(item => {
                    const data = item.data();
                    return {
                        uid: item.id,
                        nickname: String(data?.nickname || '名無し').trim().slice(0, 40) || '名無し',
                        activeAt: data?.lastActive?.toMillis?.() || 0,
                        joinedAt: data?.joinedAt?.toMillis?.() || Number.MAX_SAFE_INTEGER
                    };
                })
                .filter(person => !allowedMemberIds || allowedMemberIds.has(person.uid))
                .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));
            const knownParticipantIds = new Set(allParticipants.map(person => person.uid));
            const missingMemberIds = syncContext.roomReady
                ? syncContext.roomMemberIds.filter(memberId => !knownParticipantIds.has(memberId))
                : [];
            const cutoff = Date.now() - PARTICIPANT_ACTIVE_MS;
            const canonicalByName = new Map();
            const payerAliases = {};
            allParticipants.forEach(person => {
                const nameKey = person.nickname.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ja-JP');
                const canonical = canonicalByName.get(nameKey) || person;
                if (!canonicalByName.has(nameKey)) canonicalByName.set(nameKey, canonical);
                payerAliases[person.uid] = canonical.uid;
            });
            missingMemberIds.forEach(memberId => {
                payerAliases[memberId] = memberId;
            });
            const optionData = [
                ...[...canonicalByName.values()].map(person => ({ id: person.uid, name: person.nickname })),
                ...missingMemberIds.map((memberId, index) => ({ id: memberId, name: `参加者 ${index + canonicalByName.size + 1}` }))
            ];
            const activeCanonicalIds = new Set(allParticipants
                .filter(person => person.activeAt >= cutoff)
                .map(person => payerAliases[person.uid]));
            const names = optionData.filter(person => activeCanonicalIds.has(person.id)).map(person => person.name);
            syncContext.memberIds = syncContext.roomReady
                ? [...syncContext.roomMemberIds]
                : allParticipants.map(person => person.uid);
            syncContext.logicalMemberCount = optionData.length;
            window.expensePayerAliases = payerAliases;
            window.memberNames = Object.fromEntries(allParticipants.map(person => [person.uid, person.nickname]));
            window.liveTripMembers = optionData;
            window.currentTripMembers = optionData;

            const pElem = document.getElementById('hero-participants');
            const displayNames = names.length > 0 ? names : [nickname];
            if (pElem) pElem.textContent = '参加メンバー: ' + displayNames.join('・');
            const participantsWereReady = syncContext.participantsReady;
            syncContext.participantsReady = true;

            const deviceOwner = document.getElementById('device-owner');
            const expensePayer = document.getElementById('expense-payer');
            if (deviceOwner && expensePayer) {
                const savedOwner = deviceOwner.value;
                const savedPayer = expensePayer.value;
                const deviceOwnerId = payerAliases[uid] || optionData[0]?.id || uid;
                const canonicalSavedOwner = payerAliases[savedOwner] || savedOwner;
                const canonicalSavedPayer = payerAliases[savedPayer] || savedPayer;
                deviceOwner.replaceChildren(...optionData.map(member => new Option(member.name, member.id)));
                expensePayer.replaceChildren(...optionData.map(member => new Option(member.name, member.id)));
                if (!syncContext.deviceOwnerInitialized) {
                    deviceOwner.value = deviceOwnerId;
                    expensePayer.value = deviceOwnerId;
                    window.setLedgerDeviceOwner?.(deviceOwnerId);
                    syncContext.deviceOwnerInitialized = true;
                } else {
                    const optionIds = new Set(optionData.map(member => member.id));
                    deviceOwner.value = optionIds.has(canonicalSavedOwner) ? canonicalSavedOwner : deviceOwnerId;
                    expensePayer.value = optionIds.has(canonicalSavedPayer) ? canonicalSavedPayer : deviceOwner.value;
                }
            }

            window.dispatchEvent(new CustomEvent('shiori-members-changed', { detail: optionData }));
            renderLiveSyncState();
            if (!participantsWereReady && syncContext.roomReady) {
                flushPendingActions(syncContext.tripId, syncContext.ledgerToken).catch(() => {
                    setSyncUi('error', '台帳の送信に失敗しました', '通信状態を確認してください。入力内容はこの端末に残っています。');
                });
            }

            if (window.recalculateExpenses) window.recalculateExpenses();
        };
        window.refreshLiveParticipants = refreshParticipants;

        // Listen to participant updates for header display and PayPay select options.
        unsubscribeParticipants = onSnapshot(collection(roomRef, 'participants'), { includeMetadataChanges: true }, snapshot => {
            if (currentRunId !== syncRunId || !syncContext) return;
            syncContext.participantsVerified = snapshot.metadata?.fromCache !== true;
            latestParticipantSnapshot = snapshot;
            refreshParticipants();
        }, error => {
            if (currentRunId !== syncRunId || !syncContext) return;
            console.error('Participant sync failed', error);
            const isRevoked = /permission-denied|unauthenticated/.test(String(error?.code));
            if (isRevoked) {
                const ctx = syncContext;
                markRoomRevoked(ctx.tripId, ctx.ledgerToken);
                teardownRoomListeners(ctx);
                window.dispatchEvent(new CustomEvent('shiori-suggestions-state', { detail: { state: 'revoked' } }));
                publishLedgerAccess('', false, 'revoked');
                setIdentityControlLocked(false);
                setSyncUi('error', '参加者情報を同期できません', '管理者へ連絡し、Firestoreルールと登録リンクを確認してください。');
            } else {
                publishLedgerAccess('', false, 'offline');
                setSyncUi('local', 'オフラインで動作中', '通信復帰後に参加者情報を再同期します。立替入力はこの端末に保存できます。');
            }
        });

        const existingQueueIds = new Set(getOfflineExpensesQueue(tripId).map(item => item.id));
        const cached = readCachedExpenses()
            .map(cleanExpense)
            .filter(expense => expense.pendingSync === true && !existingQueueIds.has(expense.id))
            .filter(validExpenseForSync);
        await Promise.all(cached.map(expense => persistAction({
            type: 'upsert',
            expense,
            tripId,
            ledgerToken
        })));
        if (currentRunId !== syncRunId) return;

        unsubscribeRoom = onSnapshot(roomRef, { includeMetadataChanges: true }, snapshot => {
            if (currentRunId !== syncRunId || !syncContext) return;
            const roomData = snapshot.data() || {};
            if (snapshot.exists() && roomData.status && roomData.status !== 'active') {
                const ctx = syncContext;
                markRoomRevoked(ctx.tripId, ctx.ledgerToken);
                teardownRoomListeners(ctx);
                window.dispatchEvent(new CustomEvent('shiori-suggestions-state', { detail: { state: 'revoked' } }));
                publishLedgerAccess('', false, 'revoked');
                setIdentityControlLocked(false);
                setSyncUi('error', '配布ルームが停止されました', '管理者から新しい登録リンクを受け取ってください。');
                return;
            }
            const members = roomData.members || {};
            const roomWasReady = syncContext.roomReady;
            syncContext.roomMemberIds = Object.keys(members);
            syncContext.memberCount = syncContext.roomMemberIds.length;
            syncContext.capacity = Number.isInteger(Number(roomData.capacity)) ? Number(roomData.capacity) : 2;
            syncContext.roomReady = true;
            syncContext.roomVerified = snapshot.metadata?.fromCache !== true;
            refreshParticipants();
            renderLiveSyncState();
            if (!roomWasReady && syncContext.participantsReady) {
                flushPendingActions(syncContext.tripId, syncContext.ledgerToken).catch(() => {
                    setSyncUi('local', '台帳の送信に失敗しました', '通信状態を確認してください。入力内容はこの端末に残っています。');
                });
            }
        }, error => {
            if (currentRunId !== syncRunId) return;
            const isRevoked = /permission-denied|unauthenticated/.test(String(error?.code));
            if (isRevoked) {
                const ctx = syncContext;
                markRoomRevoked(tripId, ledgerToken);
                teardownRoomListeners(ctx);
                window.dispatchEvent(new CustomEvent('shiori-suggestions-state', { detail: { state: 'revoked' } }));
                publishLedgerAccess('', false, 'revoked');
                setIdentityControlLocked(false);
                setSyncUi('error', '配布ルームが停止されました', '管理者から新しい登録リンクを受け取ってください。');
            } else {
                publishLedgerAccess('', false, 'offline');
                setSyncUi('local', 'オフラインで動作中', '通信復帰後に自動で再同期します。立替入力はこの端末に保存できます。');
            }
        });

        unsubscribeExpenses = onSnapshot(expensesCollection, { includeMetadataChanges: true }, snapshot => {
            if (currentRunId !== syncRunId || !syncContext) return;
            if (snapshot.metadata?.fromCache === true || !navigator.onLine) return;
            const expenses = snapshot.docs
                .map(item => cleanExpense({ id: item.id, ...item.data() }))
                .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
            syncContext.verifiedExpenses = expenses;
            // The expense snapshot is frequently the last authorization signal to
            // arrive. Re-evaluate immediately so the ledger does not remain locked
            // until an unrelated room or participant update occurs.
            renderLiveSyncState();
        }, error => {
            if (currentRunId !== syncRunId) return;
            const isRevoked = /permission-denied|unauthenticated/.test(String(error?.code));
            if (isRevoked) {
                const ctx = syncContext;
                markRoomRevoked(tripId, ledgerToken);
                teardownRoomListeners(ctx);
                window.dispatchEvent(new CustomEvent('shiori-suggestions-state', { detail: { state: 'revoked' } }));
                publishLedgerAccess('', false, 'revoked');
                setIdentityControlLocked(false);
                setSyncUi('error', '台帳を同期できません', '登録リンクの有効期限または共有状態を確認してください。');
            } else {
                publishLedgerAccess('', false, 'offline');
                setSyncUi('local', 'オフラインで動作中', '通信復帰後に台帳を再同期します。端末内の入力は残っています。');
            }
        });

        if (!suggestionSyncService) {
            suggestionSyncService = createSuggestionSyncService({
                db,
                collection,
                doc,
                query,
                orderBy,
                limit,
                startAfter,
                documentId,
                FieldPath,
                deleteField,
                getDocs: getDocsFromServer,
                getAuthUid: () => auth.currentUser?.uid,
                onState: detail => window.dispatchEvent(new CustomEvent('shiori-suggestions-state', { detail })),
                onSnapshot,
                getDoc,
                setDoc,
                updateDoc,
                deleteDoc,
                runTransaction,
                serverTimestamp
            });
        }
        suggestionSyncService.setContext({
            tripId,
            roomId,
            authUid: uid
        });
        window.suggestionSyncService = suggestionSyncService;
        window.dispatchEvent(new CustomEvent('shiori-suggestions-ready'));

        if (currentRunId !== syncRunId) return;
        await flushPendingActions(tripId, ledgerToken);
    } catch (error) {
        if (currentRunId !== syncRunId) return;
        if (suggestionSyncService) {
            suggestionSyncService.destroy();
            suggestionSyncService = null;
        }
        window.suggestionSyncService = null;
        window.expensePayerAliases = {};
        const code = String(error?.code || '');
        if (code.includes('permission-denied')) {
            markRoomRevoked(tripId, activeLedgerToken);
        }
        publishLedgerAccess('', false, code.includes('permission-denied') ? 'revoked' : 'offline');
        if (code.includes('auth/operation-not-allowed')) {
            setSyncUi('error', '共有機能を利用できません', '管理者へ連絡してください。端末内では引き続き記録できます。');
        } else if (code.includes('permission-denied')) {
            setIdentityControlLocked(false);
            setSyncUi('error', '配布ルームが停止されました', '管理者から新しい登録リンクを受け取ってください。');
        } else {
            setIdentityControlLocked(false);
            setSyncUi('error', '台帳を同期できません', '通信状態を確認してください。端末内の入力は残っています。');
        }
    }
}

export function stopSyncEngine() {
    syncRunId++;
    pendingActions.splice(0, pendingActions.length);
    teardownRoomListeners();
    publishLedgerAccess();
    setIdentityControlLocked(false);
}

async function ensureAuthenticatedUser(auth) {
    if (!auth) return null;
    if (typeof auth.authStateReady === 'function') {
        try { await auth.authStateReady(); } catch {}
    }
    if (auth.currentUser) return auth.currentUser;
    const cred = await signInAnonymously(auth);
    return cred?.user || auth.currentUser;
}

function getFirebaseAuthAndDb() {
    const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    let db;
    try {
        db = initializeFirestore(app, {
            localCache: persistentLocalCache({
                tabManager: persistentMultipleTabManager()
            })
        });
    } catch (e) {
        db = getFirestore(app);
    }
    const auth = getAuth(app);
    return { app, db, auth };
}

async function getDbInstance() {
    try {
        const { db, auth } = getFirebaseAuthAndDb();
        await ensureAuthenticatedUser(auth);
        return db;
    } catch (e) {
        console.error("Error initializing general db instance:", e);
        return syncContext?.db;
    }
}

window._redeemAccessId = redeemAccessId;
window._fetchManagedTripConfig = fetchManagedTripConfig;
window._initSyncEngine = initSyncEngine;
const MANAGED_TRIP_CACHE_PREFIX = 'managed-trip-cache-v2:';
const failedInboxGrantIds = new Set();
let inboxSyncPromise = null;
let inboxSyncUid = '';
let lastInboxSyncUid = '';
let lastVisibilityInboxCheck = 0;
let lastInboxSyncAt = 0;
let authListenerInitialized = false;
let currentIsAdmin = false;

function readAllStoredTripAccess() {
    try {
        const parsed = JSON.parse(localStorage.getItem(TRIP_ACCESS_KEY) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

async function checkIsAdminUser(db, uid) {
    const cleanUid = String(uid || '').trim();
    if (!db || !cleanUid) return false;
    try {
        const snap = await withTimeout(getDoc(doc(db, 'admins', cleanUid)), 6000);
        return snap.exists() && snap.data()?.active === true;
    } catch {
        return false;
    }
}

function renderPortalAccountBar(snapshot) {
    if (typeof document === 'undefined') return;
    const labelEl = document.getElementById('portal-account-label');
    const subEl = document.getElementById('portal-account-sub');
    const syncBtn = document.getElementById('btn-portal-google-sync');
    const logoutBtn = document.getElementById('btn-portal-google-logout');
    const adminLink = document.getElementById('btn-portal-admin-link');
    if (!labelEl && !syncBtn) return;

    if (snapshot?.isGoogleLinked) {
        const name = snapshot.displayName || snapshot.email || 'Googleアカウント';
        if (labelEl) labelEl.textContent = snapshot.isAdmin ? `${name}（管理者）` : name;
        if (subEl) {
            subEl.textContent = snapshot.email
                ? `${snapshot.email} と連携済み`
                : 'Googleアカウントと連携済み';
        }
        if (syncBtn) syncBtn.textContent = '今すぐ同期';
        if (logoutBtn) logoutBtn.hidden = false;
        if (adminLink) adminLink.hidden = !snapshot.isAdmin;
    } else {
        if (labelEl) labelEl.textContent = 'ゲスト利用（この端末のみ）';
        if (subEl) subEl.textContent = 'Google連携するとPC・スマホ間でしおり棚を同期できます';
        if (syncBtn) syncBtn.textContent = 'Googleで同期';
        if (logoutBtn) logoutBtn.hidden = true;
        if (adminLink) adminLink.hidden = true;
    }
}

function publishAccountState(user, isAdmin = false) {
    const snapshot = normalizeAccountState(user, { isAdmin });
    currentIsAdmin = snapshot.isAdmin;
    if (typeof window !== 'undefined') {
        window.currentAccountState = snapshot;
        renderPortalAccountBar(snapshot);
        window.dispatchEvent(new CustomEvent('shiori-account-changed', { detail: snapshot }));
    }
    return snapshot;
}

function setPortalStatusMessage(message = '') {
    if (typeof document === 'undefined') return;
    for (const id of ['portal-status', 'welcome-status']) {
        const el = document.getElementById(id);
        if (!el) continue;
        el.textContent = message;
        el.hidden = !message;
    }
}

function buildShelfItemsPayload(accessMap) {
    const nowIso = new Date().toISOString();
    const items = {};
    Object.entries(accessMap || {}).forEach(([tripId, entry]) => {
        if (!entry || typeof entry !== 'object') return;
        const parsed = parseAccessSecret(entry.accessId || entry.invite);
        const accessId = parsed.accessId;
        const passcode = normalizePasscode(entry.passcode || parsed.passcode);
        const ledgerToken = String(entry.ledger || entry.ledgerToken || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,40}$/.test(tripId) || !ACCESS_ID_PATTERN.test(accessId) || !/^[A-Za-z0-9_-]{43}$/.test(ledgerToken)) return;
        const savedMs = Number(entry.updatedAtMs);
        const sharedAt = Number.isFinite(savedMs) && savedMs > 0 ? new Date(savedMs).toISOString() : nowIso;
        items[tripId] = {
            tripId,
            accessId: buildAccessSecret(accessId, passcode),
            ledgerToken,
            grantId: String(entry.grantId || ''),
            sharedAt
        };
    });
    return items;
}

async function pushLocalShelfToCloud(db, user, isAdmin = false, skipTripIds = null) {
    if (!db || !user || user.isAnonymous) return { pushed: false };
    const rawAccess = readAllStoredTripAccess();
    const filteredAccess = skipTripIds && skipTripIds.size > 0
        ? Object.fromEntries(Object.entries(rawAccess).filter(([id]) => !skipTripIds.has(id)))
        : rawAccess;
    const items = buildShelfItemsPayload(filteredAccess);
    const hasItems = Object.keys(items).length > 0;
    const cleanEmail = String(user.email || '').trim().toLowerCase();
    const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
        && cleanEmail.length <= 254
        && user.emailVerified !== false;
    if (!hasItems && !hasValidEmail) return { pushed: false };
    let pushed = false;

    if (isAdmin && hasItems) {
        try {
            const inboxId = await inboxGrantIdForUid(user.uid);
            if (inboxId) {
                await withTimeout(setDoc(doc(db, 'accessGrants', inboxId), {
                    kind: 'memberInbox',
                    targetUid: user.uid,
                    status: 'active',
                    items,
                    updatedAt: serverTimestamp()
                }, { merge: true }), 7000);
                pushed = true;
            }
        } catch {
            // Best-effort mirror for admin accounts
        }
    }

    const nickname = String(localStorage.getItem('user_nickname') || user.displayName || '').trim().slice(0, 40);
    const baseShelf = {
        items,
        nickname,
        updatedAt: serverTimestamp()
    };
    const shelfRef = doc(db, 'userShelves', user.uid);
    try {
        await withTimeout(setDoc(shelfRef, hasValidEmail ? { ...baseShelf, email: cleanEmail } : baseShelf, { merge: true }), 7000);
        pushed = true;
    } catch (err) {
        if (hasValidEmail && String(err?.code || '').includes('permission-denied')) {
            // Retry without email field until updated firestore.rules is deployed
            try {
                await withTimeout(setDoc(shelfRef, baseShelf, { merge: true }), 7000);
                pushed = true;
            } catch {}
        }
    }
    return { pushed };
}

async function redeemAndPersistCandidate(candidate, addedSet) {
    if (candidate.grantId && failedInboxGrantIds.has(candidate.grantId)) return false;
    const saved = storedAccessForTrip(candidate.tripId);
    const savedParsed = parseAccessSecret(saved?.accessId);
    const savedPin = normalizePasscode(saved?.passcode || savedParsed.passcode);
    const candPin = normalizePasscode(candidate.passcode || '');
    if (saved && savedParsed.accessId === candidate.accessId && saved.ledger === candidate.ledgerToken && savedPin === candPin) return true;
    try {
        const redeemed = await redeemAccessId(candidate.accessId, candPin);
        const allAccess = readAllStoredTripAccess();
        allAccess[redeemed.tripId] = {
            ledger: redeemed.ledgerToken,
            accessId: candidate.accessId,
            ...(redeemed.passcode ? { passcode: redeemed.passcode } : {}),
            grantId: redeemed.grantId,
            updatedAtMs: Date.now()
        };
        try { localStorage.setItem(TRIP_ACCESS_KEY, JSON.stringify(allAccess)); } catch {}
        try { localStorage.setItem(`${MANAGED_TRIP_CACHE_PREFIX}${redeemed.tripId}:${redeemed.grantId}`, JSON.stringify(redeemed.trip)); } catch {}
        clearPendingLockedInvite(redeemed.tripId);
        addedSet.add(redeemed.tripId);
        return true;
    } catch (err) {
        const code = String(err?.code || '');
        if ((code.includes('access/revoked') || code.includes('access/invalid') || code.includes('access/passcode-invalid')) && candidate.grantId) {
            failedInboxGrantIds.add(candidate.grantId);
        }
        return false;
    }
}

async function registerParticipantPresence(db, roomId, uid) {
    if (typeof localStorage === 'undefined') return;
    const nickname = String(localStorage.getItem('user_nickname') || '').trim().slice(0, 40);
    if (!nickname) return;
    try {
        const participantRef = doc(db, 'rooms', roomId, 'participants', uid);
        const existing = await getDoc(participantRef);
        await setDoc(participantRef, {
            nickname,
            lastActive: serverTimestamp(),
            ...(existing.exists() ? {} : { joinedAt: serverTimestamp() })
        }, { merge: true });
    } catch {
        // Best-effort presence registration
    }
}

export async function inboxGrantIdForUid(uid) {
    const cleanUid = String(uid || '').trim();
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(cleanUid)) return '';
    return sha256(`shiori-member-inbox-v1:${cleanUid}`);
}

export async function inboxGrantIdForEmail(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) return '';
    return sha256(`shiori-email-inbox-v1:${cleanEmail}`);
}

async function redeemInboxDoc(db, grantDocId, addedSet, collectionName = 'accessGrants') {
    if (!grantDocId) return { lockedCount: 0 };
    const inboxRef = doc(db, collectionName, grantDocId);
    let snap = null;
    try {
        snap = await withTimeout(getDocFromServer(inboxRef), 7000);
    } catch (err) {
        if (!String(err?.code || '').includes('permission-denied')) {
            try { snap = await withTimeout(getDoc(inboxRef), 4000); } catch { snap = null; }
        }
    }
    if (!snap?.exists()) return { lockedCount: 0 };
    const rawItems = snap.data()?.items;
    if (!rawItems || typeof rawItems !== 'object') return { lockedCount: 0 };
    const latestByTrip = new Map();
    const pendingLocked = readPendingLockedInvites();
    let lockedChanged = false;
    let lockedCount = 0;
    Object.values(rawItems).forEach(entry => {
        if (!entry || typeof entry !== 'object') return;
        const tripId = String(entry.tripId || '').trim();
        const parsed = parseAccessSecret(entry.accessId);
        const accessId = parsed.accessId;
        const passcode = normalizePasscode(entry.passcode || parsed.passcode);
        const ledgerToken = String(entry.ledgerToken || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,40}$/.test(tripId) || !ACCESS_ID_PATTERN.test(accessId) || !/^[A-Za-z0-9_-]{43}$/.test(ledgerToken)) return;
        const ts = Date.parse(entry.sharedAt || '') || 0;
        if (entry.requiresPasscode === true && !passcode) {
            const saved = storedAccessForTrip(tripId);
            const savedParsed = parseAccessSecret(saved?.accessId);
            if (!(saved && savedParsed.accessId === accessId && saved.ledger === ledgerToken)) {
                lockedCount++;
                const prevLocked = pendingLocked[tripId];
                const prevTs = Date.parse(prevLocked?.sharedAt || '') || 0;
                if (!prevLocked || ts >= prevTs) {
                    pendingLocked[tripId] = {
                        tripId,
                        accessId,
                        ledgerToken,
                        label: String(entry.label || '').slice(0, 40),
                        title: String(entry.title || '').slice(0, 120),
                        sharedAt: String(entry.sharedAt || '')
                    };
                    lockedChanged = true;
                }
            }
            return;
        }
        const prev = latestByTrip.get(tripId);
        if (!prev || ts >= prev.ts) {
            latestByTrip.set(tripId, { tripId, accessId, passcode, ledgerToken, grantId: String(entry.grantId || ''), ts });
        }
    });
    if (lockedChanged) {
        writePendingLockedInvites(pendingLocked);
        renderLockedInvites();
    }
    for (const candidate of latestByTrip.values()) {
        await redeemAndPersistCandidate(candidate, addedSet);
    }
    return { lockedCount };
}

export async function syncAccountShelfFromCloud(force = false) {
    const currentUid = (() => { try { return getApps().length ? (getAuth().currentUser?.uid || '') : ''; } catch { return ''; } })();
    if (inboxSyncPromise) {
        if (!force && inboxSyncUid === currentUid) return inboxSyncPromise;
        await inboxSyncPromise.catch(() => {});
    }
    if (!force && Date.now() - lastInboxSyncAt < 5000 && lastInboxSyncUid === currentUid) return { added: [], lockedCount: 0 };
    inboxSyncUid = currentUid;
    const syncWork = (async () => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return { added: [], lockedCount: 0 };
        const db = await withTimeout(getDbInstance(), 6000);
        if (!db) return { added: [], lockedCount: 0 };
        const user = getAuth().currentUser;
        const uid = user?.uid || '';
        const inboxId = await inboxGrantIdForUid(uid);
        if (!inboxId) return { added: [], lockedCount: 0, uid };
        lastInboxSyncAt = Date.now();
        lastInboxSyncUid = uid;
        const addedSet = new Set();
        let lockedCount = 0;

        // Tier 1 & Tier 1.5: Parallel inbox checks (member UID + strict verified email + admin-only legacy hashed email)
        const isGoogleUser = Boolean(user && !user.isAnonymous);
        let isAdmin = false;
        if (isGoogleUser) {
            isAdmin = await checkIsAdminUser(db, uid);
            publishAccountState(user, isAdmin);
        }
        const inboxTasks = [redeemInboxDoc(db, inboxId, addedSet)];
        if (isGoogleUser && user.email) {
            const cleanEmail = String(user.email).trim().toLowerCase();
            inboxTasks.push(redeemInboxDoc(db, cleanEmail, addedSet, 'userEmailInboxes'));
            if (isAdmin) {
                const emailInboxId = await inboxGrantIdForEmail(cleanEmail);
                inboxTasks.push(redeemInboxDoc(db, emailInboxId, addedSet, 'accessGrants'));
            }
        }
        const inboxResults = await Promise.allSettled(inboxTasks);
        inboxResults.forEach(res => {
            if (res.status === 'fulfilled' && res.value?.lockedCount) {
                lockedCount += res.value.lockedCount;
            }
        });

        // Tier 2: Google-authenticated admins automatically pull all active published trips
        if (isGoogleUser) {
            if (isAdmin) {
                try {
                    const distSnap = await withTimeout(getDocs(collection(db, 'adminDistributions')), 7000);
                    const dists = distSnap.docs.map(d => ({ id: d.id, ...(d.data() || {}) }));
                    const activeDists = selectLatestActiveDistributions(dists);
                    for (const candidate of activeDists) {
                        await redeemAndPersistCandidate(candidate, addedSet);
                    }
                } catch {
                    // Ignore transient network errors or timeouts
                }
            }

            // Tier 3: Optional per-user shelf sync for all Google-linked accounts
            let remoteItems = null;
            let remoteEmail = '';
            try {
                const shelfSnap = await withTimeout(getDocFromServer(doc(db, 'userShelves', uid)), 7000);
                if (shelfSnap.exists()) {
                    remoteEmail = String(shelfSnap.data()?.email || '').trim().toLowerCase();
                    if (shelfSnap.data()?.items && typeof shelfSnap.data().items === 'object') {
                        remoteItems = shelfSnap.data().items;
                    }
                }
            } catch (err) {
                if (!String(err?.code || '').includes('permission-denied')) {
                    remoteItems = null;
                }
            }
            const localAccess = readAllStoredTripAccess();
            const needsEmailSync = Boolean(user.email) && remoteEmail !== String(user.email).trim().toLowerCase();
            if (remoteItems) {
                const { merged, addedTripIds, updatedTripIds = [], changed } = mergeShelfAccessEntries(localAccess, remoteItems);
                const failedRemoteIds = new Set();
                if (changed) {
                    for (const tripId of [...addedTripIds, ...updatedTripIds]) {
                        const entry = merged[tripId];
                        if (entry) {
                            const ok = await redeemAndPersistCandidate({
                                tripId,
                                accessId: entry.accessId,
                                passcode: entry.passcode || '',
                                ledgerToken: entry.ledger,
                                grantId: entry.grantId
                            }, addedSet);
                            if (!ok) failedRemoteIds.add(tripId);
                        }
                    }
                }
                const refreshedLocalAccess = readAllStoredTripAccess();
                const localNeedsPush = Object.entries(refreshedLocalAccess).some(([id, localEntry]) => {
                    if (failedRemoteIds.has(id)) return false;
                    const remoteEntry = remoteItems[id];
                    if (!remoteEntry) return true;
                    const lp = parseAccessSecret(localEntry?.accessId);
                    const rp = parseAccessSecret(remoteEntry?.accessId);
                    const lPin = normalizePasscode(localEntry?.passcode || lp.passcode);
                    const rPin = normalizePasscode(remoteEntry?.passcode || rp.passcode);
                    const lLedger = String(localEntry?.ledger || localEntry?.ledgerToken || '');
                    const rLedger = String(remoteEntry?.ledger || remoteEntry?.ledgerToken || '');
                    const localTs = Number(localEntry?.updatedAtMs || localEntry?.sharedAtMs || 0);
                    const remoteTs = Number(remoteEntry?.updatedAtMs || (typeof remoteEntry?.sharedAt === 'string' ? Date.parse(remoteEntry.sharedAt) || 0 : 0));
                    return (lp.accessId !== rp.accessId || lLedger !== rLedger || lPin !== rPin) && localTs >= remoteTs;
                });
                if (localNeedsPush || isAdmin || needsEmailSync) {
                    await pushLocalShelfToCloud(db, user, isAdmin, failedRemoteIds);
                }
            } else {
                await pushLocalShelfToCloud(db, user, isAdmin);
            }
        }

        const storedNow = readAllStoredTripAccess();
        const pendingCount = Object.values(readPendingLockedInvites())
            .filter(item => item && typeof item === 'object' && item.tripId && !storedNow[item.tripId]).length;
        lockedCount = Math.max(lockedCount, pendingCount);
        renderLockedInvites();

        const added = [...addedSet];
        if (added.length > 0 && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('shiori-assigned-trips-updated', { detail: { added } }));
        }
        return { added, lockedCount, uid, isAdmin };
    })();

    inboxSyncPromise = withTimeout(syncWork, 20000, 'sync/timeout')
        .catch(() => {
            renderLockedInvites();
            return { added: [], lockedCount: 0, timedOut: true };
        })
        .finally(() => { inboxSyncPromise = null; inboxSyncUid = ''; });
    return inboxSyncPromise;
}

export async function syncAssignedTripsFromCloud(force = false) {
    return syncAccountShelfFromCloud(force);
}

async function finalizeGoogleAuth(db, user, previousUid = '') {
    if (!user) return { status: 'error', account: publishAccountState(null, false) };
    if (typeof localStorage !== 'undefined' && !localStorage.getItem('user_nickname')) {
        const fallbackNick = String(user.displayName || (user.email ? user.email.split('@')[0] : '') || 'ゲスト').trim().slice(0, 15);
        localStorage.setItem('user_nickname', fallbackNick);
    }
    // Immediately publish auth state and leave #welcome-overlay before awaiting Firestore reads
    publishAccountState(user, false);
    if (typeof document !== 'undefined' && document.getElementById('welcome-overlay')?.classList.contains('active') && localStorage.getItem('user_nickname')) {
        window.backToPortal?.();
    }
    const isAdmin = await checkIsAdminUser(db, user.uid);
    const account = publishAccountState(user, isAdmin);
    const syncResult = await syncAccountShelfFromCloud(true);
    if (typeof window !== 'undefined' && window.currentTripId && previousUid !== user.uid) {
        initSyncEngine(window.currentTripId).catch(() => {});
    }
    return {
        status: 'linked',
        account,
        added: syncResult?.added || [],
        lockedCount: syncResult?.lockedCount || 0
    };
}

export async function linkOrSignInWithGoogle() {
    if (typeof navigator !== 'undefined' && isInAppBrowser(navigator.userAgent)) {
        throw accessError('auth/in-app-browser', 'In-app browser unsupported');
    }
    const { auth, db } = getFirebaseAuthAndDb();
    // Read currentUser synchronously to preserve mobile user-gesture token for popups
    const currentUser = auth.currentUser;
    const previousUid = currentUser?.uid || '';
    const action = resolveGoogleLinkAction(currentUser);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    if (action === 'already-linked') {
        const isAdmin = await checkIsAdminUser(db, currentUser.uid);
        const account = publishAccountState(currentUser, isAdmin);
        const syncResult = await syncAccountShelfFromCloud(true);
        return {
            status: 'synced',
            account,
            added: syncResult?.added || [],
            lockedCount: syncResult?.lockedCount || 0
        };
    }

    if (action === 'link') {
        try {
            const result = await withTimeout(linkWithPopup(currentUser, provider), 45000, 'auth/popup-timeout');
            return finalizeGoogleAuth(db, result.user || auth.currentUser, previousUid);
        } catch (err) {
            const kind = classifyGoogleAuthError(err);
            if (kind === 'fallback-credential') {
                const cred = GoogleAuthProvider.credentialFromError(err);
                if (cred) {
                    const result = await withTimeout(signInWithCredential(auth, cred), 15000, 'auth/popup-timeout');
                    return finalizeGoogleAuth(db, result.user || auth.currentUser, previousUid);
                }
                await signInWithRedirect(auth, provider);
                return { status: 'redirecting' };
            }
            if (kind === 'fallback-redirect') {
                await linkWithRedirect(currentUser, provider);
                return { status: 'redirecting' };
            }
            if (kind === 'cancelled') return { status: 'cancelled' };
            throw err;
        }
    }

    try {
        const result = await withTimeout(signInWithPopup(auth, provider), 45000, 'auth/popup-timeout');
        return finalizeGoogleAuth(db, result.user || auth.currentUser, previousUid);
    } catch (err) {
        const kind = classifyGoogleAuthError(err);
        if (kind === 'fallback-redirect') {
            await signInWithRedirect(auth, provider);
            return { status: 'redirecting' };
        }
        if (kind === 'cancelled') return { status: 'cancelled' };
        throw err;
    }
}

export async function signOutGoogleAccount() {
    const { auth } = getFirebaseAuthAndDb();
    await signOut(auth);
    failedInboxGrantIds.clear();
    lastInboxSyncAt = 0;
    lastInboxSyncUid = '';
    writePendingLockedInvites({});
    renderLockedInvites();
    const cred = await signInAnonymously(auth);
    const account = publishAccountState(cred?.user || auth.currentUser, false);
    if (typeof window !== 'undefined' && window.currentTripId) {
        initSyncEngine(window.currentTripId).catch(() => {});
    }
    return { status: 'signed-out', account };
}

async function handleGoogleAccountSync(buttonEl) {
    const originalText = buttonEl?.textContent || '';
    if (buttonEl) {
        buttonEl.disabled = true;
        buttonEl.textContent = '同期中…';
    }
    try {
        const res = await linkOrSignInWithGoogle();
        if (res.status === 'redirecting' || res.status === 'cancelled') return res;
        const addedCount = Array.isArray(res.added) ? res.added.length : 0;
        if (addedCount > 0) {
            setPortalStatusMessage(`Google同期が完了し、${addedCount}件のしおりを追加しました！`);
        } else if (res.lockedCount > 0) {
            setPortalStatusMessage('Google連携が完了しました！届いている招待カードからパスコードを入力してください。');
        } else {
            setPortalStatusMessage('Googleアカウントと同期しました。');
        }
        return res;
    } catch (err) {
        console.error('Google account sync error:', err);
        const code = String(err?.code || '');
        if (code === 'auth/in-app-browser') {
            setPortalStatusMessage('LINEやGmailのアプリ内ブラウザではGoogleログインが制限されます。メニューから「Safari / Chromeで開く」を選んで再度お試しください。');
        } else if (code === 'auth/popup-timeout') {
            setPortalStatusMessage('Googleログインがタイムアウトしました。ポップアップを許可してもう一度お試しください。');
        } else {
            setPortalStatusMessage('Google連携に失敗しました。ポップアップ許可と通信状態を確認してください。');
        }
        return { status: 'error', error: err };
    } finally {
        if (buttonEl) {
            buttonEl.disabled = false;
            const snapshot = typeof window !== 'undefined' ? window.currentAccountState : null;
            buttonEl.textContent = snapshot?.isGoogleLinked ? '今すぐ同期' : (originalText || 'Googleで同期');
        }
    }
}

async function handleGoogleSignOut(buttonEl) {
    if (buttonEl) buttonEl.disabled = true;
    try {
        await signOutGoogleAccount();
        setPortalStatusMessage('Google連携を解除しました（端末内のしおりは保持されます）。');
    } catch (err) {
        console.error('Google sign-out error:', err);
        setPortalStatusMessage('Google連携の解除に失敗しました。');
    } finally {
        if (buttonEl) buttonEl.disabled = false;
    }
}

function initAuthSyncLifecycle() {
    if (authListenerInitialized || typeof window === 'undefined' || typeof document === 'undefined') return;
    authListenerInitialized = true;
    try {
        const { auth, db } = getFirebaseAuthAndDb();
        getRedirectResult(auth)
            .then(result => {
                if (result?.user) return finalizeGoogleAuth(db, result.user);
            })
            .catch(async err => {
                if (classifyGoogleAuthError(err) === 'fallback-credential') {
                    const cred = GoogleAuthProvider.credentialFromError(err);
                    if (cred) {
                        try {
                            const signed = await signInWithCredential(auth, cred);
                            await finalizeGoogleAuth(db, signed.user || auth.currentUser);
                            return;
                        } catch {}
                    }
                }
                if (classifyGoogleAuthError(err) !== 'cancelled') {
                    setPortalStatusMessage('Googleログインを完了できませんでした。Safari / Chrome で再度お試しください。');
                }
            });
        let authStateSeq = 0;
        onAuthStateChanged(auth, async user => {
            const seq = ++authStateSeq;
            if (!user) {
                publishAccountState(null, false);
                return;
            }
            const isAdmin = !user.isAnonymous ? await checkIsAdminUser(db, user.uid) : false;
            if (seq !== authStateSeq || auth.currentUser?.uid !== user.uid) return;
            publishAccountState(user, isAdmin);
            if (!user.isAnonymous || localStorage.getItem('user_nickname')) {
                syncAccountShelfFromCloud(false).catch(() => {});
            }
        });
    } catch {
        // Defer safely if Firebase cannot initialize immediately
    }
}

window._stopSyncEngine = stopSyncEngine;
window._renderLockedInvites = renderLockedInvites;
window._syncAssignedTrips = syncAssignedTripsFromCloud;
window._syncAccountShelf = syncAccountShelfFromCloud;
window._linkOrSignInWithGoogle = linkOrSignInWithGoogle;
window._signOutGoogleAccount = signOutGoogleAccount;
window._handleGoogleAccountSync = handleGoogleAccountSync;
window._handleGoogleSignOut = handleGoogleSignOut;

initAuthSyncLifecycle();
if (typeof localStorage !== 'undefined' && localStorage.getItem('user_nickname')) {
    syncAccountShelfFromCloud().catch(() => {});
}
if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && localStorage.getItem('user_nickname') && Date.now() - lastVisibilityInboxCheck > 15000) {
            lastVisibilityInboxCheck = Date.now();
            syncAccountShelfFromCloud(true).catch(() => {});
        }
    });
}

window.addEventListener('offline', () => {
    if (window.currentTripId) publishLedgerAccess('', false, 'offline');
});

window.addEventListener('online', () => {
    const tripId = String(window.currentTripId || '');
    if (!tripId) return;
    publishLedgerAccess('', false, 'offline');
    initSyncEngine(tripId).catch(() => {
        publishLedgerAccess('', false, 'offline');
    });
});
