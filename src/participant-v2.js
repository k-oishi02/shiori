import { getTripNowState, migrateTripToV2, settlementTransfers } from './trip-v2-index.js';
import { resolveMapFields, mapHref, mapSearchQuery, renderInteractiveRouteMap } from './map-links.js';
import { createDiscussionPanel } from './discussion-ui.js';
import { createLiveItineraryController } from './live-itinerary.js';
import { appleMapsUrl, buildNavigationTargets, navigationLaunchUrl, navigationPreference } from './navigation-picker.js';
import { extractReceiptWithGemini, GEMINI_API_KEY_STORAGE } from './admin-transfer.js';

window.shioriMapFields = resolveMapFields;
window.shioriMapHref = mapHref;
window.shioriMapSearchQuery = mapSearchQuery;

let activeTrip = null;
let nowTimer = null;
let notificationTimers = [];
const liveItinerary = createLiveItineraryController();
let navigationPicker = null;
let routeMapControllers = [];

const safeStorage = {
  get(key, fallback = '') {
    try { return localStorage.getItem(key) ?? fallback; } catch (error) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { /* Storage is optional. */ }
  }
};

function settingKey(name) {
  return `shiori-v2-${activeTrip?.tripId || 'default'}-${name}`;
}

function effectiveTheme(trip) {
  const saved = safeStorage.get(settingKey('theme'), trip.theme?.mode || 'auto');
  if (saved !== 'auto') return saved;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(trip) {
  const root = document.documentElement;
  const theme = effectiveTheme(trip);
  root.dataset.tripTheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f4f1ea' : '#242424');
  root.style.setProperty('--v2-accent', trip.theme?.accent || '#f4d35e');
  root.style.setProperty('--accent', trip.theme?.accent || '#f4d35e');
}

function formatClock(date) {
  return new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo' }).format(date);
}

function refreshNowAssistant() {
  if (!activeTrip || activeTrip.features?.nowMode === false) return;
  const state = getTripNowState(activeTrip, new Date());
  const card = document.getElementById('now-mode');
  const countdown = document.getElementById('now-countdown');
  if (!card || !countdown) return;
  card.classList.toggle('departure-late', state.departureLate);
  if (state.next?.card.travelMinutesFromPrevious && state.recommendedDeparture) {
    const prefix = state.departureLate ? '出発目安を過ぎています' : `${formatClock(state.recommendedDeparture)}までに出発`;
    countdown.textContent = `${prefix} · 移動約${state.next.card.travelMinutesFromPrevious}分`;
  }
}

function notificationId(item, minutes) {
  return `${activeTrip.tripId}:${item.dayKey}:${item.card.cardId}:${minutes}`;
}

async function showTripNotification(item, minutes) {
  const id = notificationId(item, minutes);
  if (safeStorage.get(`shiori-notified-${id}`)) return;
  safeStorage.set(`shiori-notified-${id}`, '1');
  const options = {
    body: `${item.card.time} ${item.card.title}${minutes ? `まであと${minutes}分` : 'の時間です'}`,
    icon: 'images/shiori-icon-v2-192.png',
    badge: 'images/shiori-icon-v2-192.png',
    tag: id,
    data: { url: location.href }
  };
  const registration = await navigator.serviceWorker?.ready.catch(() => null);
  if (registration?.showNotification) await registration.showNotification(activeTrip.title, options);
  else new Notification(activeTrip.title, options);
}

function clearNotificationTimers() {
  notificationTimers.forEach(timer => clearTimeout(timer));
  notificationTimers = [];
}

function scheduleNotifications() {
  clearNotificationTimers();
  if (!activeTrip?.features?.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;
  const state = getTripNowState(activeTrip, new Date());
  const now = Date.now();
  state.timeline.forEach(item => {
    (item.card.notifyBeforeMinutes || []).forEach(minutes => {
      const delay = item.start.getTime() - Number(minutes) * 60000 - now;
      if (delay >= 0 && delay <= 86400000) notificationTimers.push(setTimeout(() => showTripNotification(item, minutes), delay));
    });
  });
}

async function setNotifications(enabled) {
  if (!('Notification' in window)) return false;
  if (enabled && Notification.permission !== 'granted') {
    const result = await Notification.requestPermission();
    if (result !== 'granted') return false;
  }
  activeTrip.features.notifications = enabled;
  safeStorage.set(settingKey('notifications'), enabled ? '1' : '0');
  scheduleNotifications();
  return true;
}

function ensureSettingsDialog() {
  let dialog = document.getElementById('trip-settings-dialog');
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'trip-settings-dialog';
  dialog.className = 'v2-settings-dialog';
  dialog.innerHTML = `
    <div class="v2-settings-head"><h2>しおり設定</h2><button type="button" class="v2-settings-button" data-close>閉じる</button></div>
    <div class="v2-settings-body">
      <label>表示テーマ<select id="participant-theme"><option value="auto">端末に合わせる</option><option value="dark">ダーク</option><option value="light">ライト</option></select></label>
      <label>MAPボタン<select id="participant-map"><option value="ask">毎回選ぶ</option><option value="google">Google Maps</option><option value="yahoo">Yahoo!カーナビ</option><option value="waze">Waze</option><option value="apple">Apple Maps（従来設定）</option></select></label>
      <label class="v2-settings-toggle"><input id="participant-notifications" type="checkbox"><span>予定前の通知を受け取る</span></label>
      <small>無料運用の端末内通知です。通知許可が必要で、しおりを開いている間だけ予定時刻をお知らせします。</small>
      <small>「毎回選ぶ」では、MAPを押すたびにGoogle Maps・Yahoo!カーナビ・Wazeから選択できます。</small>
      <div class="v2-settings-account">
        <strong id="settings-account-status">ゲスト利用（この端末のみ）</strong>
        <small>Google連携するとPC・スマホ間でしおり棚を同期できます。</small>
        <div class="v2-settings-account-actions">
          <button type="button" id="settings-google-sync-btn" class="j-btn primary">Googleで同期</button>
          <button type="button" id="settings-google-logout-btn" class="j-btn" hidden>連携解除</button>
        </div>
      </div>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#settings-google-sync-btn').addEventListener('click', event => {
    window._handleGoogleAccountSync?.(event.currentTarget);
  });
  dialog.querySelector('#settings-google-logout-btn').addEventListener('click', event => {
    window._handleGoogleSignOut?.(event.currentTarget);
  });
  window.addEventListener('shiori-account-changed', () => refreshSettingsAccountUi(dialog));
  refreshSettingsAccountUi(dialog);
  dialog.querySelector('#participant-theme').addEventListener('change', event => {
    if (!activeTrip) return;
    safeStorage.set(settingKey('theme'), event.target.value);
    applyTheme(activeTrip);
  });
  dialog.querySelector('#participant-map').addEventListener('change', event => {
    if (!activeTrip) return;
    safeStorage.set(settingKey('navigation-app'), event.target.value);
    applyMapPreference();
  });
  dialog.querySelector('#participant-notifications').addEventListener('change', async event => {
    if (!activeTrip) return;
    const accepted = await setNotifications(event.target.checked);
    event.target.checked = accepted && event.target.checked;
  });
  return dialog;
}

function isMapButton(link) {
  if (!link) return false;
  const label = link.querySelector('.j-btn-label')?.textContent?.trim();
  return label === '地図' || label === 'MAP';
}

function applyMapPreference() {
  document.querySelectorAll('.j-card[data-map-query]').forEach(card => {
    const source = { mapQuery: card.dataset.mapQuery || '', mapUrl: card.dataset.mapUrl || '' };
    const maps = resolveMapFields(source);
    const query = maps.mapQuery;
    if (!query && !maps.mapUrl) return;
    const mapLink = [...card.querySelectorAll('a.j-btn')].find(isMapButton);
    if (!mapLink) return;
    const google = mapHref(source);
    mapLink.href = maps.mapUrl || preferredMapUrl(query, google);
  });
}

function launchWithFallback(appUrl, webUrl) {
  if (!webUrl) return;
  if (!appUrl) {
    window.location.href = webUrl;
    return;
  }
  let appOpened = false;
  const detectBackground = () => { if (document.hidden) appOpened = true; };
  document.addEventListener('visibilitychange', detectBackground);
  window.location.href = appUrl;
  window.setTimeout(() => {
    document.removeEventListener('visibilitychange', detectBackground);
    if (!appOpened && !document.hidden) window.location.href = webUrl;
  }, 1200);
}

function openNavigationTarget(id, source) {
  if (id === 'apple') {
    const url = appleMapsUrl(source);
    if (url) window.location.href = url;
    return;
  }
  const target = buildNavigationTargets(source)[id];
  if (!target?.url) return;
  if (target.id === 'yahoo' && target.needsSearch && target.copyText && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(target.copyText).catch(() => {});
  }
  const launchUrl = navigationLaunchUrl(target, {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints
  });
  const usesAppLaunch = launchUrl && launchUrl !== target.url;
  launchWithFallback(usesAppLaunch ? launchUrl : '', target.url);
}

function ensureNavigationPicker() {
  if (navigationPicker) return navigationPicker;
  const dialog = document.createElement('dialog');
  dialog.id = 'navigation-picker-dialog';
  dialog.className = 'v2-navigation-picker';
  dialog.innerHTML = `
    <div class="v2-navigation-head"><div><small>NAVIGATION</small><h2>ナビを選ぶ</h2><p>この目的地を開くアプリを選択してください</p></div><button type="button" class="v2-navigation-close" data-close aria-label="閉じる">×</button></div>
    <div class="v2-navigation-body">
      <p class="v2-navigation-destination" data-destination></p>
      <p class="v2-navigation-route-hint" data-route-hint hidden></p>
      <button type="button" class="v2-navigation-option google" data-navigation="google"><span class="v2-navigation-brand">G</span><span class="v2-navigation-copy"><strong>Google Maps</strong><small>施設情報も一緒に確認</small></span><span class="v2-navigation-arrow">↗</span></button>
      <button type="button" class="v2-navigation-option yahoo" data-navigation="yahoo"><span class="v2-navigation-brand">Y!</span><span class="v2-navigation-copy"><strong>Yahoo!カーナビ</strong><small data-yahoo-note>日本の道路案内を重視</small></span><span class="v2-navigation-arrow">↗</span></button>
      <button type="button" class="v2-navigation-option waze" data-navigation="waze"><span class="v2-navigation-brand">W</span><span class="v2-navigation-copy"><strong>Waze</strong><small>渋滞・事故情報を重視</small></span><span class="v2-navigation-arrow">↗</span></button>
      <label class="v2-navigation-remember"><input type="checkbox" data-remember><span>次回からこのアプリを使う</span></label>
      <small class="v2-navigation-safety">運転中は操作せず、安全な場所に停車して選択してください。</small>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
    const button = event.target.closest('[data-navigation]');
    if (!button || !dialog._navigationSource) return;
    const id = button.dataset.navigation;
    if (dialog.querySelector('[data-remember]').checked) safeStorage.set(settingKey('navigation-app'), id);
    const source = dialog._navigationSource;
    dialog.close();
    openNavigationTarget(id, source);
  });
  navigationPicker = dialog;
  return dialog;
}

function showNavigationPicker(source) {
  const dialog = ensureNavigationPicker();
  const targets = buildNavigationTargets(source);
  dialog._navigationSource = source;
  dialog.querySelector('[data-destination]').textContent = source.title || source.mapQuery || '目的地';
  const hintNode = dialog.querySelector('[data-route-hint]');
  if (hintNode) {
    const hintText = source.routeHint || (source.waypoints ? `経由: ${source.waypoints}` : '');
    hintNode.textContent = hintText ? `推奨ルート: ${hintText}` : '';
    hintNode.hidden = !hintText;
  }
  dialog.querySelector('[data-yahoo-note]').textContent = targets.yahoo.note;
  dialog.querySelector('[data-remember]').checked = false;
  dialog.showModal();
}

function handleMapButtonClick(event) {
  const link = event.target.closest('a.j-btn');
  if (!isMapButton(link)) return;
  const card = link.closest('.j-card');
  if (!card) return;
  const source = {
    title: card.dataset.mapTitle || '',
    mapQuery: card.dataset.mapQuery || '',
    mapUrl: card.dataset.mapUrl || '',
    routeHint: card.dataset.routeHint || '',
    waypoints: card.dataset.waypoints || ''
  };
  const preference = navigationPreference(safeStorage.get(settingKey('navigation-app'), 'ask'));
  event.preventDefault();
  if (preference === 'ask') showNavigationPicker(source);
  else openNavigationTarget(preference, source);
}

function refreshSettingsAccountUi(dialog) {
  if (!dialog) return;
  const statusEl = dialog.querySelector('#settings-account-status');
  const syncBtn = dialog.querySelector('#settings-google-sync-btn');
  const logoutBtn = dialog.querySelector('#settings-google-logout-btn');
  const account = typeof window !== 'undefined' ? window.currentAccountState : null;
  if (account?.isGoogleLinked) {
    const label = account.displayName || account.email || 'Googleアカウント';
    if (statusEl) statusEl.textContent = account.isAdmin ? `${label}（管理者・同期中）` : `${label}（同期中）`;
    if (syncBtn) syncBtn.textContent = '今すぐ同期';
    if (logoutBtn) logoutBtn.hidden = false;
  } else {
    if (statusEl) statusEl.textContent = 'ゲスト利用（この端末のみ）';
    if (syncBtn) syncBtn.textContent = 'Googleで同期';
    if (logoutBtn) logoutBtn.hidden = true;
  }
}

function openSettingsDialog() {
  if (!activeTrip) return;
  const dialog = ensureSettingsDialog();
  dialog.querySelector('#participant-theme').value = safeStorage.get(settingKey('theme'), activeTrip.theme?.mode || 'auto');
  dialog.querySelector('#participant-map').value = navigationPreference(safeStorage.get(settingKey('navigation-app'), 'ask'));
  dialog.querySelector('#participant-notifications').checked = activeTrip.features?.notifications === true && 'Notification' in window && Notification.permission === 'granted';
  refreshSettingsAccountUi(dialog);
  dialog.showModal();
}

function installSettingsButton() {
  window.openTripSettings = openSettingsDialog;
  const actions = document.querySelector('.now-actions');
  if (!actions || actions.querySelector('.v2-settings-button')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'v2-settings-button';
  button.textContent = 'SETTINGS';
  button.setAttribute('aria-label', 'しおり設定を開く');
  button.addEventListener('click', openSettingsDialog);
  actions.append(button);
}

function currentExpenseMembers() {
  if (Array.isArray(window.liveTripMembers) && window.liveTripMembers.length) return window.liveTripMembers;
  if (Array.isArray(window.currentTripMembers) && window.currentTripMembers.length) return window.currentTripMembers;
  return [{ id: 'local', name: safeStorage.get('user_nickname', '参加者') }];
}

function renderExpenseParticipants() {
  const container = document.getElementById('expense-participants');
  const mode = document.getElementById('expense-split-mode')?.value || 'equal';
  if (!container) return;
  container.hidden = mode === 'equal';
  const members = currentExpenseMembers();
  const checked = new Set([...container.querySelectorAll('input:checked')].map(input => input.value));
  container.replaceChildren(...members.map(member => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = member.id;
    input.checked = mode === 'equal' ? true : (checked.size ? checked.has(member.id) : true);
    label.append(input, document.createTextNode(member.name));
    return label;
  }));
  updateExpenseSplitPreview();
}

function updateExpenseSplitPreview(event) {
  const splitSelect = document.getElementById('expense-split-mode');
  const allInputs = [...document.querySelectorAll('#expense-participants input[type="checkbox"]')];
  const checkedInputs = allInputs.filter(input => input.checked);
  if (event?.target?.matches?.('#expense-participants input[type="checkbox"]') && splitSelect && allInputs.length > 0) {
    if (checkedInputs.length > 0 && checkedInputs.length < allInputs.length) {
      splitSelect.value = 'selected';
    } else if (checkedInputs.length === allInputs.length && splitSelect.value === 'selected') {
      splitSelect.value = 'equal';
    }
  }
  const mode = splitSelect?.value || 'equal';
  const amount = Math.max(0, Math.round(Number(document.getElementById('expense-amount')?.value) || 0));
  const members = currentExpenseMembers();
  const useSelected = mode === 'selected' || (allInputs.length > 0 && checkedInputs.length < allInputs.length);
  const selected = useSelected
    ? checkedInputs
    : members.map(member => ({ value: member.id }));
  const names = useSelected
    ? checkedInputs.map(input => input.parentElement?.textContent?.trim()).filter(Boolean)
    : members.map(member => member.name);
  const help = document.getElementById('expense-split-help');
  const preview = document.getElementById('expense-split-preview');
  if (help) help.textContent = useSelected
    ? 'この支出を負担する人だけにチェックしてください。2人だけの割り勘にも対応しています。'
    : '登録メンバー全員で同額ずつ負担します。';
  if (!preview) return;
  if (!selected.length) {
    preview.textContent = '負担するメンバーを1人以上選んでください。';
    preview.dataset.state = 'warning';
    return;
  }
  preview.dataset.state = 'ready';
  const share = amount ? Math.floor(amount / selected.length) : 0;
  const remainder = amount ? amount - share * selected.length : 0;
  const amountText = amount ? `1人あたり約${new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 }).format(amount / selected.length)}` : '金額を入力すると1人分を表示します';
  preview.textContent = `${names.join('・')}の${selected.length}人で負担 · ${amountText}${remainder ? `（端数${remainder}円は精算時に調整）` : ''}`;
}

function handleExpenseSplitModeChange() {
  const mode = document.getElementById('expense-split-mode')?.value || 'equal';
  if (mode === 'equal') {
    document.querySelectorAll('#expense-participants input[type="checkbox"]').forEach(input => {
      input.checked = true;
    });
  }
  renderExpenseParticipants();
}

export function migrateParticipantTrip(raw) {
  activeTrip = migrateTripToV2(raw, raw?.tripId || 'trip');
  window.shioriPreferredMapUrl = preferredMapUrl;
  return activeTrip;
}


let discussionPanel = null;
function refreshParticipantDiscussion() {
  if (!discussionPanel || !activeTrip) return;
  const service = window.suggestionSyncService;
  const context = service?.getCurrentContext();
  if (context?.tripId === activeTrip.tripId) discussionPanel.connect({ service, context });
  else discussionPanel.disconnect('共有の相談には、有効な配布先への接続が必要です。');
  discussionPanel.setVisible(document.getElementById('tab-talk')?.classList.contains('active') === true);
}
function handleDiscussionState(event) {
  if (!discussionPanel) return;
  discussionPanel.onConnection(event.detail?.state || 'stopped');
}
function handleDiscussionOnline() {
  refreshParticipantDiscussion();
}
function handleDiscussionVisibility() {
  if (document.visibilityState === 'visible') reconnectDiscussionIfNeeded();
}
function reconnectDiscussionIfNeeded() {
  if (!activeTrip?.tripId) return;
  if (window.currentLedgerAccess?.reason === 'revoked') {
    refreshParticipantDiscussion();
    return;
  }
  const expectedTripId = activeTrip.tripId;
  const current = window.suggestionSyncService?.getCurrentContext?.();
  if (current?.tripId === expectedTripId) {
    refreshParticipantDiscussion();
    return;
  }
  const initialize = window._initSyncEngine;
  if (typeof initialize !== 'function') {
    refreshParticipantDiscussion();
    return;
  }
  Promise.resolve(initialize(expectedTripId)).finally(() => {
    if (activeTrip?.tripId === expectedTripId) refreshParticipantDiscussion();
  });
}
function activateDiscussion() {
  if (!discussionPanel) discussionPanel = createDiscussionPanel(document.getElementById('participant-discussion'), {
    getName: () => safeStorage.get('user_nickname', '参加者'),
    onReconnect: () => { if (activeTrip?.tripId) window._initSyncEngine?.(activeTrip.tripId); }
  });
  window.removeEventListener('shiori-suggestions-ready', refreshParticipantDiscussion);
  window.removeEventListener('shiori-tab-changed', refreshParticipantDiscussion);
  window.removeEventListener('shiori-suggestions-state', handleDiscussionState);
  window.removeEventListener('online', handleDiscussionOnline);
  document.removeEventListener('visibilitychange', handleDiscussionVisibility);
  window.addEventListener('shiori-suggestions-ready', refreshParticipantDiscussion);
  window.addEventListener('shiori-tab-changed', refreshParticipantDiscussion);
  window.addEventListener('shiori-suggestions-state', handleDiscussionState);
  window.addEventListener('online', handleDiscussionOnline);
  document.addEventListener('visibilitychange', handleDiscussionVisibility);
  refreshParticipantDiscussion();
}

function destroyRouteMaps() {
  routeMapControllers.forEach(ctrl => ctrl?.destroy?.());
  routeMapControllers = [];
}

function installDayRouteMaps(trip) {
  destroyRouteMaps();
  if (!trip?.days || typeof document === 'undefined') return;
  Object.entries(trip.days).forEach(([dayKey, cards]) => {
    const panel = document.getElementById(`tab-${dayKey}`) || document.getElementById(dayKey);
    if (!panel || !Array.isArray(cards) || !cards.length) return;
    panel.querySelectorAll('.route-map-disclosure[data-route-map-day]').forEach(el => el.remove());

    const details = document.createElement('details');
    details.className = 'route-map-disclosure';
    details.dataset.routeMapDay = dayKey;
    const summary = document.createElement('summary');
    summary.className = 'route-map-summary';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = '🗺 ルートマップ';
    const metaSmall = document.createElement('small');
    metaSmall.textContent = `${cards.length}スポットの移動順を俯瞰`;
    summary.append(titleSpan, metaSmall);

    const mount = document.createElement('div');
    mount.className = 'route-map-mount';
    details.append(summary, mount);

    const strip = panel.querySelector('.journey-strip');
    if (strip) strip.after(details);
    else panel.prepend(details);

    let mountedCtrl = null;
    details.addEventListener('toggle', () => {
      if (!details.open || mountedCtrl) return;
      mountedCtrl = renderInteractiveRouteMap(mount, {
        trip,
        dayKey,
        cards,
        onSelectCard(cardId) {
          const target = panel.querySelector(`.j-card[data-card-id="${cardId}"]`);
          if (target) {
            target.classList.add('is-expanded');
            target.setAttribute('aria-expanded', 'true');
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        },
        onNavigateCard(card) {
          const preference = navigationPreference(safeStorage.get(settingKey('navigation-app'), 'ask'));
          const source = {
            title: card?.title || '',
            mapQuery: card?.mapQuery || '',
            mapUrl: card?.mapUrl || '',
            routeHint: card?.routeHint || '',
            waypoints: card?.waypoints || ''
          };
          if (preference === 'ask') showNavigationPicker(source);
          else openNavigationTarget(preference, source);
        }
      });
      routeMapControllers.push(mountedCtrl);
    });
  });
}

function compressReceiptImage(file, maxWidth = 1024, quality = 0.78) {
  return new Promise(resolve => {
    if (!file || typeof FileReader === 'undefined') { resolve(null); return; }
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        resolve({ base64: dataUrl.split(',')[1] || '', mimeType: file.type || 'image/jpeg' });
        return;
      }
      const img = new Image();
      img.onerror = () => resolve({ base64: dataUrl.split(',')[1] || '', mimeType: file.type || 'image/jpeg' });
      img.onload = () => {
        const scale = Math.min(1, maxWidth / Math.max(1, img.width));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve({ base64: dataUrl.split(',')[1] || '', mimeType: file.type || 'image/jpeg' }); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve({ base64: compressed.split(',')[1] || '', mimeType: 'image/jpeg' });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function bindReceiptSmartFill() {
  if (typeof document === 'undefined') return;
  const applyBtn = document.getElementById('expense-smart-apply');
  if (!applyBtn || applyBtn.dataset.bound === '1') return;
  applyBtn.dataset.bound = '1';
  const keyInput = document.getElementById('participant-gemini-key');
  if (keyInput) {
    keyInput.value = safeStorage.get(GEMINI_API_KEY_STORAGE, '');
    keyInput.addEventListener('input', () => {
      const v = keyInput.value.trim();
      if (v) safeStorage.set(GEMINI_API_KEY_STORAGE, v);
      else try { localStorage.removeItem(GEMINI_API_KEY_STORAGE); } catch {}
    });
  }
  applyBtn.addEventListener('click', async () => {
    const status = document.getElementById('expense-smart-status');
    const rawText = document.getElementById('expense-smart-text')?.value || '';
    const file = document.getElementById('expense-smart-photo')?.files?.[0] || null;
    if (!rawText.trim() && !file) {
      if (status) status.textContent = 'テキストを貼り付けるか、レシート写真を選択してください。';
      return;
    }
    const apiKey = keyInput?.value?.trim() || '';
    if (file && !apiKey) {
      if (status) status.textContent = '写真OCRにはGemini APIキーを設定してください。';
      return;
    }
    applyBtn.disabled = true;
    const prevText = applyBtn.textContent;
    const expectedTripId = activeTrip?.tripId || '';
    applyBtn.textContent = '抽出中…';
    try {
      const img = file ? await compressReceiptImage(file) : null;
      const res = await extractReceiptWithGemini({
        rawText,
        imageBase64: img?.base64 || '',
        imageMimeType: img?.mimeType || 'image/jpeg',
        apiKey
      });
      if (expectedTripId && activeTrip?.tripId !== expectedTripId) return;
      const amountEl = document.getElementById('expense-amount');
      const catEl = document.getElementById('expense-category');
      const noteEl = document.getElementById('expense-note');
      if (res.data.amount > 0 && amountEl) amountEl.value = String(res.data.amount);
      if (res.data.category && catEl) catEl.value = res.data.category;
      if (res.data.note && noteEl) noteEl.value = res.data.note;
      updateExpenseSplitPreview();
      if (status) {
        status.textContent =
          file && res.source !== 'gemini' && !rawText.trim()
            ? '⚠️ レシート写真の読み取りに失敗しました。APIキーや通信状態を確認して再度お試しください。'
            : res.source === 'gemini'
              ? '✨ Gemini OCRで抽出しました。内容を確認して登録してください。'
              : '✨ テキストから自動抽出しました。内容を確認して登録してください。';
      }
    } finally {
      applyBtn.disabled = false;
      applyBtn.textContent = prevText;
    }
  });
}

export function activateParticipantV2(raw) {
  activeTrip = raw === activeTrip ? activeTrip : migrateParticipantTrip(raw);
  const savedNotifications = safeStorage.get(settingKey('notifications'));
  if (savedNotifications) activeTrip.features.notifications = savedNotifications === '1';
  applyTheme(activeTrip);
  applyMapPreference();
  installDayRouteMaps(activeTrip);
  bindReceiptSmartFill();
  installSettingsButton();
  document.removeEventListener('click', handleMapButtonClick);
  document.addEventListener('click', handleMapButtonClick);
  document.getElementById('now-mode')?.toggleAttribute('hidden', activeTrip.features?.nowMode === false);
  document.getElementById('btn-expenses')?.toggleAttribute('hidden', activeTrip.features?.expenses === false);
  nowTimer && clearInterval(nowTimer);
  refreshNowAssistant();
  nowTimer = setInterval(refreshNowAssistant, 30000);
  scheduleNotifications();
  document.getElementById('expense-split-mode')?.removeEventListener('change', handleExpenseSplitModeChange);
  document.getElementById('expense-split-mode')?.addEventListener('change', handleExpenseSplitModeChange);
  document.getElementById('expense-amount')?.removeEventListener('input', updateExpenseSplitPreview);
  document.getElementById('expense-amount')?.addEventListener('input', updateExpenseSplitPreview);
  document.getElementById('expense-participants')?.removeEventListener('change', updateExpenseSplitPreview);
  document.getElementById('expense-participants')?.addEventListener('change', updateExpenseSplitPreview);
  window.removeEventListener('shiori-members-changed', renderExpenseParticipants);
  window.addEventListener('shiori-members-changed', renderExpenseParticipants);
  renderExpenseParticipants();
  activateDiscussion();
  liveItinerary.activate(activeTrip);
  return activeTrip;
}

export function deactivateParticipantV2() {
  window.removeEventListener('shiori-suggestions-ready', refreshParticipantDiscussion);
  window.removeEventListener('shiori-tab-changed', refreshParticipantDiscussion);
  window.removeEventListener('shiori-suggestions-state', handleDiscussionState);
  window.removeEventListener('online', handleDiscussionOnline);
  document.removeEventListener('visibilitychange', handleDiscussionVisibility);
  discussionPanel?.destroy();
  discussionPanel = null;
  if (nowTimer) clearInterval(nowTimer);
  nowTimer = null;
  clearNotificationTimers();
  document.getElementById('expense-split-mode')?.removeEventListener('change', handleExpenseSplitModeChange);
  document.getElementById('expense-amount')?.removeEventListener('input', updateExpenseSplitPreview);
  document.getElementById('expense-participants')?.removeEventListener('change', updateExpenseSplitPreview);
  window.removeEventListener('shiori-members-changed', renderExpenseParticipants);
  document.removeEventListener('click', handleMapButtonClick);
  if (navigationPicker?.open) navigationPicker.close();
  const settingsDialog = document.getElementById('trip-settings-dialog');
  if (settingsDialog?.open) settingsDialog.close();
  destroyRouteMaps();
  liveItinerary.deactivate();
  activeTrip = null;
}

export function preferredMapUrl(query, fallbackUrl = '') {
  const preference = navigationPreference(safeStorage.get(settingKey('navigation-app'), 'ask'));
  const isDrivingRoute = /\/maps\/dir\//.test(String(fallbackUrl));
  if (preference === 'yahoo' || preference === 'waze') {
    const targets = buildNavigationTargets({ mapQuery: query });
    return targets[preference]?.url || fallbackUrl;
  }
  return preference === 'apple' && query
    ? isDrivingRoute
      ? `https://maps.apple.com/?daddr=${encodeURIComponent(query)}&dirflg=d`
      : `https://maps.apple.com/?q=${encodeURIComponent(query)}`
    : fallbackUrl;
}

window.shioriSettlementTransfers = settlementTransfers;
window.shioriRenderExpenseParticipants = renderExpenseParticipants;
