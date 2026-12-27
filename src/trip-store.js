/**
 * TripStore: Reactive State Container for SHIORI Participant Viewer
 *
 * Implements a single-source-of-truth pub/sub state container with slice isolation,
 * array preservation, prototype pollution defense, and a backward-compatibility
 * window bridge for non-modular companion scripts.
 */

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function syncToWindow(state) {
  if (typeof window === 'undefined') return;
  const trip = state.activeTrip;
  const access = state.currentAccess;

  window.currentTripId = (trip && trip.tripId) ? trip.tripId : (access && access.tripId) ? access.tripId : '';
  window.currentTripLedgerToken = (access && (access.ledgerToken || access.ledger))
    ? (access.ledgerToken || access.ledger)
    : (trip && trip.ledgerToken ? trip.ledgerToken : '');
  window.currentTripData = trip || null;
  window.currentTripTitle = trip ? (trip.subtitle || trip.title || '旅行') : '';
  window.currentTripDate = (trip && trip.startDate) ? trip.startDate : '';
  window.currentTripEndDate = (trip && trip.endDate) ? trip.endDate : '';
  window.currentTripMembers = (trip && Array.isArray(trip.members) && trip.members.length)
    ? trip.members
    : (trip && Array.isArray(window.liveTripMembers) ? window.liveTripMembers : []);
}

export function createInitialTripState() {
  return {
    activeTrip: null,
    currentAccess: null,
    syncState: { mode: 'idle', status: 'ready' },
    weather: {},
    checklist: [],
    expenses: [],
    portalTrips: [],
    slices: {
      activeTrip: null,
      currentAccess: null,
      syncState: { mode: 'idle', status: 'ready' },
      weather: {},
      checklist: [],
      expenses: [],
      portalTrips: []
    }
  };
}

/**
 * Creates a reactive TripStore instance.
 * @param {object} [initialState] Optional initial state override.
 * @returns {object} TripStore instance with getState, setState, subscribe, getSlice, setSlice.
 */
export function createTripStore(initialState = createInitialTripState()) {
  let state = { ...initialState };
  if (!state.slices || typeof state.slices !== 'object' || Array.isArray(state.slices)) {
    state.slices = {};
  }
  const defaultSlices = ['activeTrip', 'currentAccess', 'syncState', 'weather', 'checklist', 'expenses', 'portalTrips'];
  for (const key of defaultSlices) {
    if (!Object.prototype.hasOwnProperty.call(state.slices, key) && Object.prototype.hasOwnProperty.call(state, key)) {
      state.slices[key] = state[key];
    }
  }

  const listeners = new Set();
  syncToWindow(state);

  return {
    /**
     * Returns the current state snapshot.
     */
    getState: () => state,

    /**
     * Merges a partial state object and notifies subscribers.
     * Guards against array patches, nullish, primitives, and prototype pollution keys.
     * @param {object|Function} updater Partial state object or function (prevState) => partialState.
     */
    setState: (updater) => {
      const patch = typeof updater === 'function' ? updater(state) : updater;
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        const cleanPatch = {};
        for (const key of Object.keys(patch)) {
          if (BLOCKED_KEYS.has(key)) continue;
          cleanPatch[key] = patch[key];
        }
        state = { ...state, ...cleanPatch };
        if (state.slices && typeof state.slices === 'object') {
          const updatedSlices = { ...state.slices };
          for (const key of Object.keys(cleanPatch)) {
            if (Object.prototype.hasOwnProperty.call(updatedSlices, key)) {
              updatedSlices[key] = cleanPatch[key];
            }
          }
          state.slices = updatedSlices;
        }
        syncToWindow(state);
        listeners.forEach(fn => fn(state));
      }
    },

    /**
     * Subscribes a listener function to state changes.
     * @param {Function} listener Callback invoked with new state on changes.
     * @returns {Function} Unsubscribe function.
     */
    subscribe: (listener) => {
      if (typeof listener !== 'function') {
        throw new TypeError('Subscriber listener must be a function');
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * Retrieves a named state slice with prototype pollution protection.
     * @param {string} sliceName Name of the slice.
     */
    getSlice: (sliceName) => {
      if (typeof sliceName !== 'string' || BLOCKED_KEYS.has(sliceName)) {
        return undefined;
      }
      if (state.slices && Object.prototype.hasOwnProperty.call(state.slices, sliceName)) {
        return state.slices[sliceName];
      }
      if (Object.prototype.hasOwnProperty.call(state, sliceName)) {
        return state[sliceName];
      }
      return undefined;
    },

    /**
     * Updates a named state slice and notifies subscribers.
     * Preserves Array instances as Arrays, avoiding accidental object spread.
     * @param {string} sliceName Name of the slice.
     * @param {object|Array|Function} updater Partial slice object, array, or updater function.
     */
    setSlice: (sliceName, updater) => {
      if (typeof sliceName !== 'string' || BLOCKED_KEYS.has(sliceName)) {
        return undefined;
      }
      const currentSlice = (state.slices && Object.prototype.hasOwnProperty.call(state.slices, sliceName))
        ? state.slices[sliceName]
        : (Object.prototype.hasOwnProperty.call(state, sliceName) ? state[sliceName] : undefined);

      const patch = typeof updater === 'function' ? updater(currentSlice) : updater;

      let newSlice;
      if (Array.isArray(patch)) {
        newSlice = patch;
      } else if (
        typeof currentSlice === 'object' && currentSlice !== null && !Array.isArray(currentSlice) &&
        typeof patch === 'object' && patch !== null && !Array.isArray(patch)
      ) {
        newSlice = { ...currentSlice, ...patch };
      } else {
        newSlice = patch;
      }

      const newSlices = { ...(state.slices || {}), [sliceName]: newSlice };
      state = { ...state, slices: newSlices };
      if (Object.prototype.hasOwnProperty.call(state, sliceName) || defaultSlices.includes(sliceName)) {
        state[sliceName] = newSlice;
      }

      syncToWindow(state);
      listeners.forEach(fn => fn(state));
      return newSlice;
    }
  };
}

const SHELF_TRIP_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const SHELF_ACCESS_ID_RE = /^[A-Z2-9]{12}$/;
const SHELF_LEDGER_RE = /^[A-Za-z0-9_-]{43}$/;

function normalizeShelfAccessId(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function parseShelfAccessSecret(value) {
  const raw = String(value || '').trim();
  const sep = raw.indexOf(':');
  if (sep < 0) return { accessId: normalizeShelfAccessId(raw), passcode: '' };
  const passcode = raw.slice(sep + 1).trim().replace(/\s+/g, '').replace(/:/g, '').slice(0, 16);
  return { accessId: normalizeShelfAccessId(raw.slice(0, sep)), passcode };
}

function toTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeShelfEntry(tripId, raw) {
  if (!SHELF_TRIP_ID_RE.test(tripId) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = parseShelfAccessSecret(raw.accessId || raw.invite);
  const accessId = parsed.accessId;
  const passcode = String(raw.passcode || parsed.passcode || '').trim().replace(/\s+/g, '').replace(/:/g, '').slice(0, 16);
  const ledger = String(raw.ledger || raw.ledgerToken || '').trim();
  if (!SHELF_ACCESS_ID_RE.test(accessId) || !SHELF_LEDGER_RE.test(ledger)) return null;
  const grantId = String(raw.grantId || '').trim();
  const updatedAtMs = Math.max(toTimestampMs(raw.updatedAtMs), toTimestampMs(raw.updatedAt), toTimestampMs(raw.sharedAt));
  return { ledger, accessId, ...(passcode ? { passcode } : {}), grantId, updatedAtMs };
}

export function normalizeAccountState(user, { isAdmin = false } = {}) {
  if (!user || !user.uid) {
    return {
      signedIn: false,
      isAnonymous: true,
      isGoogleLinked: false,
      isAdmin: false,
      uid: '',
      email: '',
      displayName: '',
      photoURL: '',
      providerIds: []
    };
  }
  const providerIds = Array.isArray(user.providerData)
    ? user.providerData.map(p => String(p?.providerId || '')).filter(Boolean)
    : [];
  const isAnonymous = user.isAnonymous === true && !providerIds.includes('google.com');
  const isGoogleLinked = !isAnonymous && (providerIds.includes('google.com') || Boolean(user.email));
  return {
    signedIn: true,
    isAnonymous,
    isGoogleLinked,
    isAdmin: Boolean(isAdmin && isGoogleLinked),
    uid: String(user.uid),
    email: String(user.email || ''),
    displayName: String(user.displayName || '').slice(0, 60),
    photoURL: String(user.photoURL || ''),
    providerIds
  };
}

export function resolveGoogleLinkAction(user) {
  if (!user || !user.uid) return 'sign-in';
  const providerIds = Array.isArray(user.providerData)
    ? user.providerData.map(p => String(p?.providerId || '')).filter(Boolean)
    : [];
  if (user.isAnonymous === true && !providerIds.includes('google.com')) return 'link';
  return 'already-linked';
}

export function classifyGoogleAuthError(error) {
  const code = String(error?.code || '');
  if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') return 'fallback-credential';
  if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') return 'fallback-redirect';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return 'cancelled';
  return 'error';
}

export function isInAppBrowser(ua = '') {
  return /\b(Line\/|FBAN|FBAV|Instagram|MicroMessenger|Twitter|GSA\/)\b|; wv\)/i.test(String(ua || ''));
}

export function mergeShelfAccessEntries(localMap = {}, remoteMap = {}) {
  const merged = {};
  const addedTripIds = [];
  const updatedTripIds = [];
  let changed = false;

  const safeLocal = (localMap && typeof localMap === 'object' && !Array.isArray(localMap)) ? localMap : {};
  const safeRemote = (remoteMap && typeof remoteMap === 'object' && !Array.isArray(remoteMap)) ? remoteMap : {};

  for (const [tripId, raw] of Object.entries(safeLocal)) {
    if (BLOCKED_KEYS.has(tripId)) continue;
    const entry = normalizeShelfEntry(tripId, raw);
    if (entry) merged[tripId] = entry;
  }

  for (const [tripId, raw] of Object.entries(safeRemote)) {
    if (BLOCKED_KEYS.has(tripId)) continue;
    const remote = normalizeShelfEntry(tripId, raw);
    if (!remote) continue;
    const existing = merged[tripId];
    if (!existing) {
      merged[tripId] = remote;
      addedTripIds.push(tripId);
      changed = true;
      continue;
    }
    const sameCredentials =
      existing.accessId === remote.accessId &&
      existing.ledger === remote.ledger &&
      (existing.passcode || '') === (remote.passcode || '');
    if (sameCredentials) {
      if (remote.updatedAtMs > existing.updatedAtMs || (!existing.grantId && remote.grantId)) {
        merged[tripId] = {
          ledger: existing.ledger,
          accessId: existing.accessId,
          ...(existing.passcode ? { passcode: existing.passcode } : {}),
          grantId: existing.grantId || remote.grantId,
          updatedAtMs: Math.max(existing.updatedAtMs, remote.updatedAtMs)
        };
      }
      continue;
    }
    if (remote.updatedAtMs >= existing.updatedAtMs) {
      merged[tripId] = remote;
      updatedTripIds.push(tripId);
      changed = true;
    }
  }

  return { merged, addedTripIds, updatedTripIds, changed };
}

export function selectLatestActiveDistributions(distributions = []) {
  const byTrip = new Map();
  const list = Array.isArray(distributions) ? distributions : [];
  for (const d of list) {
    if (!d || typeof d !== 'object' || d.status !== 'active') continue;
    const tripId = String(d.tripId || '').trim();
    const parsed = parseShelfAccessSecret(d.accessId);
    const accessId = parsed.accessId;
    const passcode = String(d.passcode || parsed.passcode || '').trim().replace(/\s+/g, '').replace(/:/g, '').slice(0, 16);
    const ledgerToken = String(d.ledgerToken || '').trim();
    const grantId = String(d.grantId || '').trim();
    if (!SHELF_TRIP_ID_RE.test(tripId) || !SHELF_ACCESS_ID_RE.test(accessId) || !SHELF_LEDGER_RE.test(ledgerToken) || !grantId) {
      continue;
    }
    const updatedAtMs = Math.max(toTimestampMs(d.updatedAt), toTimestampMs(d.createdAt));
    const prev = byTrip.get(tripId);
    if (!prev || updatedAtMs >= prev.updatedAtMs) {
      byTrip.set(tripId, { tripId, accessId, ...(passcode ? { passcode } : {}), ledgerToken, grantId, updatedAtMs });
    }
  }
  return [...byTrip.values()];
}
