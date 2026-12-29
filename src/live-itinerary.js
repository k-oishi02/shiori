import { mapHref, resolveMapFields } from './map-links.js';
import {
  applyJourneyStatus,
  buildJourneyRecap,
  cleanJourneyStop,
  extractGoogleTimelineVisits,
  journeyDateForDay,
  journeyPhase,
  journeyRecapStorageKey,
  normalizeJourneyRecord,
  setJourneyNote,
  setJourneyPhoto
} from './journey-v4.js';
import {
  shiftedTime,
  buildTimeline,
  activeItem,
  cardMap
} from './itinerary-calc.js';

const LIVE_STATE_VERSION = 4;
const VALID_STATUS = new Set(['arrived', 'done', 'skipped']);
const MAX_TIMELINE_FILE_BYTES = 150 * 1024 * 1024;

function safeCopy(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value == null ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;
  }
}

function localDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

function dayNumber(dayKey) {
  return Math.max(1, Number(String(dayKey).replace(/^day/, '')) || 1);
}

function dateForDay(startDate, dayKey) {
  const date = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + dayNumber(dayKey) - 1);
  return date.toISOString().slice(0, 10);
}

function stateKey(tripId) {
  return `shiori-journey-v${LIVE_STATE_VERSION}:${tripId}`;
}

function legacyStateKey(tripId) {
  return `shiori-live-itinerary-v1:${tripId}`;
}

function emptyState(trip) {
  return {
    version: LIVE_STATE_VERSION,
    tripId: trip.tripId,
    selectedDay: '',
    days: {},
    records: {},
    history: [],
    updatedAt: ''
  };
}

function normalizeDayState(source, cards) {
  const extraCards = (Array.isArray(source?.extraCards) ? source.extraCards : [])
    .slice(0, 100)
    .map((card, index) => cleanJourneyStop(card, `extra-${index}`))
    .filter(Boolean);
  const ids = [...cards, ...extraCards].map(card => card.cardId);
  const known = new Set(ids);
  const suppliedOrder = Array.isArray(source?.order) ? source.order.filter(id => known.has(id)) : [];
  const order = [...new Set([...suppliedOrder, ...ids])];
  const status = {};
  Object.entries(source?.status || {}).forEach(([id, value]) => {
    if (known.has(id) && VALID_STATUS.has(value)) status[id] = value;
  });
  const delay = source?.delay && Number.isFinite(Number(source.delay.minutes))
    ? {
        minutes: Math.max(0, Math.min(240, Math.round(Number(source.delay.minutes)))),
        fromCardId: known.has(source.delay.fromCardId) ? source.delay.fromCardId : order.find(id => !status[id]) || order[0] || ''
      }
    : { minutes: 0, fromCardId: '' };
  return { order, status, delay, extraCards };
}

function normalizeState(trip, stored) {
  const source = stored?.tripId === trip.tripId ? stored : null;
  const state = source
    ? { ...emptyState(trip), ...source }
    : emptyState(trip);
  state.version = LIVE_STATE_VERSION;
  state.days = {};
  Object.entries(trip.days || {}).forEach(([dayKey, cards]) => {
    state.days[dayKey] = normalizeDayState(source?.days?.[dayKey], cards);
  });
  state.history = Array.isArray(source?.history) ? source.history.slice(-10) : [];
  state.records = Object.fromEntries(Object.entries(source?.records || {})
    .filter(([cardId]) => /^[A-Za-z0-9_-]{1,120}$/.test(cardId))
    .map(([cardId, record]) => [cardId, normalizeJourneyRecord(record)]));
  if (!Object.hasOwn(state.days, state.selectedDay)) state.selectedDay = '';
  return state;
}

function snapshotState(state) {
  const lightRecords = {};
  Object.entries(state.records || {}).forEach(([id, rec]) => {
    if (!rec || typeof rec !== 'object') return;
    const { photo: _omit, ...rest } = rec;
    lightRecords[id] = safeCopy(rest);
  });
  return { selectedDay: state.selectedDay, days: safeCopy(state.days), records: lightRecords, updatedAt: state.updatedAt };
}


function routeForCard(card) {
  const route = (card.links || []).find(link => link.kind === 'route' || link.label === 'ルート');
  if (route?.url) return route.url;
  const maps = resolveMapFields(card);
  if (!maps.mapQuery && !maps.mapUrl) return '';
  const google = maps.mapQuery
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(maps.mapQuery)}${card.waypoints ? `&waypoints=${encodeURIComponent(card.waypoints)}` : ''}&travelmode=driving`
    : mapHref(card);
  return window.shioriPreferredMapUrl?.(maps.mapQuery, google) || maps.mapUrl || google;
}


function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function actualRecordLabel(record) {
  const values = [];
  const time = value => value
    ? new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo' }).format(new Date(value))
    : '';
  if (record?.arrivedAt) values.push(`到着 ${time(record.arrivedAt)}`);
  if (record?.doneAt) values.push(`完了 ${time(record.doneAt)}`);
  if (record?.skippedAt) values.push(`見送り ${time(record.skippedAt)}`);
  if (record?.note) values.push(record.note);
  return values.join(' · ');
}

export function createLiveItineraryController() {
  let trip = null;
  let state = null;
  let bindings = null;
  let timer = null;
  let syncOffline = false;
  let root = null;
  let dialog = null;
  let listBindings = null;
  let activationGen = 0;
  let importSeq = 0;
  let timelineWorker = null;

  function renderNetworkState() {
    const note = root?.querySelector('[data-live="offline-note"]');
    if (note) note.hidden = navigator.onLine && !syncOffline;
  }

  function handleLedgerAccess(event) {
    syncOffline = event?.detail?.live === false && event?.detail?.reason === 'offline';
    renderNetworkState();
  }

  function persist() {
    state.updatedAt = new Date().toISOString();
    return writeJson(stateKey(trip.tripId), state);
  }

  function remember(label, extra = {}) {
    state.history.push({ label, snapshot: snapshotState(state), at: new Date().toISOString(), ...extra });
    state.history = state.history.slice(-10);
  }

  function mutate(label, callback, extra = {}) {
    const prevState = safeCopy(state);
    remember(label, extra);
    callback();
    if (!persist()) {
      state = prevState;
      render();
      window.alert('端末の保存容量が不足しているため変更を保存できませんでした。写真や不要なデータを整理してから再度お試しください。');
      return false;
    }
    render();
    return true;
  }

  function defaultDayKey() {
    const keys = Object.keys(trip.days || {}).sort((a, b) => dayNumber(a) - dayNumber(b));
    const today = localDateKey();
    return keys.find(key => dateForDay(trip.startDate, key) === today)
      || keys.find(key => dateForDay(trip.startDate, key) > today)
      || keys.at(-1)
      || '';
  }

  function selectedDayKey() {
    return state.selectedDay || defaultDayKey();
  }

  function setStatus(cardId, status) {
    const dayKey = selectedDayKey();
    mutate(status === 'skipped' ? '予定をスキップ' : status === 'done' ? '予定を完了' : '到着を記録', () => {
      if (status) state.days[dayKey].status[cardId] = status;
      else delete state.days[dayKey].status[cardId];
      state.records = applyJourneyStatus(state.records, cardId, status, new Date().toISOString());
    });
  }

  function setDelay(minutes) {
    const dayKey = selectedDayKey();
    const timeline = buildTimeline(trip, state, dayKey);
    const active = activeItem(timeline, dateForDay(trip.startDate, dayKey));
    mutate(minutes ? `${minutes}分の遅れを反映` : '遅れを解除', () => {
      state.days[dayKey].delay = {
        minutes,
        fromCardId: minutes ? active?.card.cardId || state.days[dayKey].order[0] || '' : ''
      };
    });
  }

  function moveCard(cardId, direction) {
    const day = state.days[selectedDayKey()];
    const index = day.order.indexOf(cardId);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= day.order.length) return;
    mutate('予定の順番を変更', () => {
      [day.order[index], day.order[nextIndex]] = [day.order[nextIndex], day.order[index]];
    });
  }

  function undo() {
    if (!state.history.length) return;
    const prevState = safeCopy(state);
    const previous = state.history.pop();
    if (!previous) return;
    state.selectedDay = previous.snapshot.selectedDay || '';
    state.days = previous.snapshot.days;
    const prevRecords = previous.snapshot.records || {};
    const currentRecords = state.records || {};
    const mergedRecords = {};
    Object.entries(prevRecords).forEach(([id, rec]) => {
      if (!rec || typeof rec !== 'object') return;
      mergedRecords[id] = currentRecords[id]?.photo ? { ...rec, photo: currentRecords[id].photo } : rec;
    });
    Object.entries(currentRecords).forEach(([id, rec]) => {
      if (rec?.photo && !mergedRecords[id]) mergedRecords[id] = { photo: rec.photo };
    });
    if (previous.photoBackup) {
      Object.entries(previous.photoBackup).forEach(([id, photo]) => {
        if (photo) mergedRecords[id] = { ...(mergedRecords[id] || {}), photo };
      });
    }
    if (previous.photoChange) {
      const { cardId, prevPhoto } = previous.photoChange;
      if (prevPhoto) {
        mergedRecords[cardId] = { ...(mergedRecords[cardId] || {}), photo: prevPhoto };
      } else if (mergedRecords[cardId]) {
        const { photo: _drop, ...rest } = mergedRecords[cardId];
        if (Object.keys(rest).length) mergedRecords[cardId] = rest;
        else delete mergedRecords[cardId];
      }
    }
    state.records = mergedRecords;
    state.updatedAt = new Date().toISOString();
    if (!persist()) {
      state = prevState;
      render();
      window.alert('端末の保存容量が不足しているため元に戻せませんでした。');
      return;
    }
    render();
  }

  function resetDay() {
    const dayKey = selectedDayKey();
    if (!window.confirm('この端末で行った当日の変更を元に戻しますか？公開済みの旅程は変わりません。')) return;
    const affectedIds = new Set([
      ...(trip.days?.[dayKey] || []).map(card => card.cardId),
      ...(state.days?.[dayKey]?.extraCards || []).map(card => card.cardId)
    ]);
    const photoBackup = {};
    affectedIds.forEach(id => { if (state.records?.[id]?.photo) photoBackup[id] = state.records[id].photo; });
    mutate('当日の変更をリセット', () => {
      state.records = Object.fromEntries(Object.entries(state.records || {}).filter(([cardId]) => !affectedIds.has(cardId)));
      state.days[dayKey] = normalizeDayState({}, trip.days[dayKey] || []);
    }, Object.keys(photoBackup).length ? { photoBackup } : {});
  }

  function editJourneyItem(item) {
    if (!item?.card?.cardId) return;
    const card = item.card;
    if (card.isJourneyExtra) {
      const title = window.prompt('立ち寄り先の名称', card.title);
      if (title == null || !title.trim()) return;
      const note = window.prompt('食べたもの・印象など', item.record?.note || card.desc || '');
      if (note == null) return;
      mutate('現地追加を編集', () => {
        const target = state.days[item.dayKey].extraCards.find(candidate => candidate.cardId === card.cardId);
        if (target) target.title = title.trim().slice(0, 120);
        state.records = setJourneyNote(state.records, card.cardId, note);
      });
      return;
    }
    const note = window.prompt(`${card.title}の旅メモ`, item.record?.note || '');
    if (note == null) return;
    mutate('旅メモを更新', () => {
      state.records = setJourneyNote(state.records, card.cardId, note);
    });
  }

  function removeExtraItem(item) {
    if (!item?.card?.isJourneyExtra) return;
    const prevPhoto = state.records?.[item.card.cardId]?.photo;
    mutate('現地追加を削除', () => {
      const day = state.days[item.dayKey];
      day.extraCards = day.extraCards.filter(card => card.cardId !== item.card.cardId);
      day.order = day.order.filter(cardId => cardId !== item.card.cardId);
      delete day.status[item.card.cardId];
      delete state.records[item.card.cardId];
    }, prevPhoto ? { photoBackup: { [item.card.cardId]: prevPhoto } } : {});
  }

  function addStop(form) {
    const dayKey = selectedDayKey();
    const title = form.querySelector('[data-live="add-stop-title"]')?.value.trim() || '';
    if (!title) return;
    const now = new Date();
    const added = cleanJourneyStop({
      cardId: `live-${crypto.randomUUID()}`,
      title,
      time: new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo' }).format(now),
      desc: form.querySelector('[data-live="add-stop-note"]')?.value || '',
      mapQuery: form.querySelector('[data-live="add-stop-map"]')?.value || '',
      addedAt: now.toISOString()
    });
    if (!added) return;
    mutate('現地で立ち寄り先を追加', () => {
      state.days[dayKey].extraCards.push(added);
      state.days[dayKey].order.push(added.cardId);
      state.days[dayKey].status[added.cardId] = 'done';
      state.records = applyJourneyStatus(state.records, added.cardId, 'done', added.addedAt);
      if (added.desc) state.records = setJourneyNote(state.records, added.cardId, added.desc);
    });
    form.reset();
  }

  async function importTimeline(file, output) {
    if (!file || !output || !trip) return;
    if (timelineWorker) { timelineWorker.terminate(); timelineWorker = null; }
    const gen = activationGen;
    const seq = ++importSeq;
    if (file.size > MAX_TIMELINE_FILE_BYTES) {
      output.textContent = '150MB以下のTimeline JSONを選択してください。';
      return;
    }
    const addVisits = visits => {
      if (gen !== activationGen || seq !== importSeq || !trip || !state) return;
      if (!visits.length) { output.textContent = '旅行期間内の訪問候補を見つけられませんでした。'; return; }
      if (!window.confirm(`${visits.length}件の訪問候補を端末内の実績へ追加します。よろしいですか？`)) { output.textContent = '取り込みをキャンセルしました。'; return; }
      let addedCount = 0;
      const saved = mutate('Google Timelineを取り込み', () => {
        visits.forEach((visit, index) => {
          const dayKey = Object.keys(trip.days || {}).find(key => journeyDateForDay(trip.startDate, key) === visit.date);
          if (!dayKey) return;
          const day = state.days[dayKey];
          if (day.extraCards.some(card => card.mapQuery === visit.mapQuery && card.time === visit.time)) return;
          const added = cleanJourneyStop({ cardId: `timeline-${crypto.randomUUID()}`, title: visit.title || `Timeline訪問地点 ${index + 1}`, time: visit.time, mapQuery: visit.mapQuery, desc: 'Google Maps Timelineから取り込み', addedAt: visit.startTime });
          if (!added) return;
          day.extraCards.push(added); day.order.push(added.cardId); day.status[added.cardId] = 'done';
          state.records = applyJourneyStatus(state.records, added.cardId, 'done', added.addedAt); addedCount += 1;
        });
      });
      if (saved) output.textContent = `${addedCount}件を追加しました。名称やメモは「メモ」ボタンから整えられます。`;
    };
    output.textContent = 'Timelineを読み込み中…';
    try {
      const text = await file.text();
      if (gen !== activationGen || seq !== importSeq || !trip || !state) return;
      if (typeof Worker === 'function') {
        await new Promise((resolve, reject) => {
          const worker = new Worker('./src/timeline-worker.js', { type: 'module' });
          timelineWorker = worker;
          worker.onmessage = event => {
            if (gen !== activationGen || seq !== importSeq) { worker.terminate(); if (timelineWorker === worker) timelineWorker = null; resolve(); return; }
            if (event.data?.type === 'progress') output.textContent = event.data.message;
            if (event.data?.type === 'result') { addVisits(event.data.visits || []); worker.terminate(); if (timelineWorker === worker) timelineWorker = null; resolve(); }
            if (event.data?.type === 'error') { worker.terminate(); if (timelineWorker === worker) timelineWorker = null; reject(new Error(event.data.message)); }
          };
          worker.onerror = error => { worker.terminate(); if (timelineWorker === worker) timelineWorker = null; reject(error); };
          worker.postMessage({ text, startDate: trip.startDate, endDate: trip.endDate });
        });
      } else {
        addVisits(extractGoogleTimelineVisits(JSON.parse(text), { startDate: trip.startDate, endDate: trip.endDate }));
      }
    } catch (error) {
      if (seq === importSeq && timelineWorker) { timelineWorker.terminate(); timelineWorker = null; }
      if (gen === activationGen && seq === importSeq && output) {
        output.textContent = 'JSONを読み込めませんでした。Google Maps Timelineの書き出しファイルを確認してください。';
      }
    }
  }
  function openRecap() {
    const hasActual = Object.values(state.records || {}).some(record => record?.status)
      || Object.values(state.days || {}).some(day => day.extraCards?.length);
    const publicRecap = window.shioriFindRecapForTrip?.(trip);
    if (!hasActual && publicRecap) {
      location.href = `${publicRecap.href}&trip=${encodeURIComponent(trip.tripId)}`;
      return;
    }
    if (!hasActual) {
      window.alert('まだ実際の記録がありません。「到着」「完了」「見送り」、または「立ち寄り先を現地追加」で旅の記録を残してください。');
      dialog?.showModal();
      return;
    }
    const recap = buildJourneyRecap(trip, state);
    const recapKey = journeyRecapStorageKey(trip.tripId);
    if (!writeJson(recapKey, recap)) {
      const strippedRecords = Object.fromEntries(
        Object.entries(state.records || {}).map(([id, rec]) => {
          if (!rec || typeof rec !== 'object') return [id, rec];
          const { photo: _omit, ...rest } = rec;
          return [id, rest];
        })
      );
      if (!writeJson(recapKey, buildJourneyRecap(trip, { ...state, records: strippedRecords }))) {
        window.alert('端末の保存容量が不足しているため、旅の記録を保存できませんでした。');
        return;
      }
      window.alert('保存容量の都合により、写真を除いて旅の記録を作成しました。');
    }
    location.href = `./recap.html?local=${encodeURIComponent(trip.tripId)}`;
  }

  function openDay(dayKey) {
    const button = document.querySelector(`[aria-controls="tab-${dayKey}"]`);
    window.switchTab?.(`tab-${dayKey}`, button);
    button?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    document.getElementById(`tab-${dayKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openActiveMemo() {
    const dayKey = selectedDayKey();
    const timeline = buildTimeline(trip, state, dayKey);
    const item = activeItem(timeline, dateForDay(trip.startDate, dayKey)) || timeline.items.at(-1);
    if (item) editJourneyItem(item);
  }

  function openCosts() {
    const button = document.getElementById('btn-expenses');
    if (!button) return;
    window.switchTab?.('tab-expenses', button);
  }

  function renderCards(timeline) {
    const statusById = new Map();
    Object.values(state?.days || {}).forEach(day => {
      Object.entries(day?.status || {}).forEach(([cid, st]) => {
        if (st) statusById.set(cid, st);
      });
    });
    timeline.items.forEach(item => {
      if (item.status) statusById.set(item.card.cardId, item.status);
    });
    document.querySelectorAll('.j-card[data-card-id]').forEach(cardNode => {
      const id = cardNode.dataset.cardId;
      const st = statusById.get(id) || state?.records?.[id]?.status || '';
      cardNode.classList.toggle('live-done', st === 'done');
      cardNode.classList.toggle('live-skipped', st === 'skipped');
      cardNode.classList.toggle('live-arrived', st === 'arrived');
    });
  }

  function compressPhotoToDataUrl(file, maxWidth = 720, quality = 0.72) {
    return new Promise(resolve => {
      if (!file || typeof FileReader === 'undefined') { resolve(''); return; }
      const reader = new FileReader();
      reader.onerror = () => resolve('');
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (typeof Image === 'undefined' || typeof document === 'undefined') { resolve(dataUrl); return; }
        const img = new Image();
        img.onerror = () => resolve('');
        img.onload = () => {
          let w = Math.min(maxWidth, Math.max(1, img.width));
          let q = quality;
          let out = '';
          for (let attempt = 0; attempt < 5; attempt++) {
            const scale = Math.min(1, w / Math.max(1, img.width));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) { resolve(''); return; }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            out = canvas.toDataURL('image/jpeg', q);
            if (out.length <= 180000) break;
            q = Math.max(0.4, q - 0.12);
            w = Math.max(320, Math.round(w * 0.8));
          }
          resolve(out.length <= 180000 ? out : '');
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderDialog(timeline, { forceList = false } = {}) {
    if (!dialog) return;
    if (!forceList && !dialog.open) return;
    const dayKey = selectedDayKey();
    const select = dialog.querySelector('[data-live="day-select"]');
    select.replaceChildren(...Object.keys(trip.days || {}).sort((a, b) => dayNumber(a) - dayNumber(b)).map(key => {
      const option = new Option(`${dayNumber(key)}日目 · ${trip.dayLabels?.[key] || ''}`, key);
      option.selected = key === dayKey;
      return option;
    }));
    dialog.querySelectorAll('[data-live-delay]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.liveDelay) === state.days[dayKey].delay.minutes));
    });
    listBindings?.abort();
    listBindings = new AbortController();
    const rowOpt = { signal: listBindings.signal };
    const list = dialog.querySelector('[data-live="plan-list"]');
    list.replaceChildren(...timeline.items.map((item, index) => {
      const row = element('li', `live-plan-row ${item.status ? `is-${item.status}` : ''}`);
      const copy = element('div', 'live-plan-copy');
      copy.append(element('span', 'live-plan-time', item.time.label), element('strong', '', item.card.title));
      const actual = actualRecordLabel(item.record);
      if (actual) copy.append(element('span', 'live-plan-record', actual));
      const actions = element('div', 'live-plan-row-actions');
      const up = element('button', 'live-mini-action', '↑');
      up.type = 'button'; up.disabled = index === 0; up.setAttribute('aria-label', `${item.card.title}を上へ移動`);
      up.addEventListener('click', () => moveCard(item.card.cardId, -1), rowOpt);
      const down = element('button', 'live-mini-action', '↓');
      down.type = 'button'; down.disabled = index === timeline.items.length - 1; down.setAttribute('aria-label', `${item.card.title}を下へ移動`);
      down.addEventListener('click', () => moveCard(item.card.cardId, 1), rowOpt);
      const toggleLabel = item.card.isJourneyExtra ? '削除' : item.status === 'skipped' ? '戻す' : '見送り';
      const toggle = element('button', 'live-mini-action', toggleLabel);
      toggle.type = 'button';
      toggle.setAttribute('aria-label', item.card.isJourneyExtra ? `${item.card.title}を現地追加から削除` : item.status === 'skipped' ? `${item.card.title}を予定へ戻す` : `${item.card.title}を見送り`);
      toggle.addEventListener('click', () => item.card.isJourneyExtra ? removeExtraItem(item) : setStatus(item.card.cardId, item.status === 'skipped' ? '' : 'skipped'), rowOpt);
      const edit = element('button', 'live-mini-action', 'メモ');
      edit.type = 'button'; edit.setAttribute('aria-label', `${item.card.title}の名称または旅メモを編集`);
      edit.addEventListener('click', () => editJourneyItem(item), rowOpt);
      const photoLabel = element('label', 'live-mini-action live-photo-btn', item.record?.photo ? '📷 済' : '📷 写真');
      photoLabel.setAttribute('aria-label', `${item.card.title}にRECAP用写真を追加`);
      const photoInput = document.createElement('input');
      photoInput.type = 'file'; photoInput.accept = 'image/*'; photoInput.hidden = true;
      photoInput.addEventListener('change', async () => {
        const gen = activationGen;
        const file = photoInput.files?.[0];
        if (!file) return;
        const dataUrl = await compressPhotoToDataUrl(file);
        if (gen !== activationGen || !trip || !state) return;
        if (!dataUrl) {
          window.alert('写真サイズが大きすぎるため保存できませんでした。別の写真をお試しください。');
          return;
        }
        const prevPhoto = state.records?.[item.card.cardId]?.photo || '';
        mutate('写真を更新', () => {
          state.records = setJourneyPhoto(state.records, item.card.cardId, dataUrl);
        }, { photoChange: { cardId: item.card.cardId, prevPhoto } });
      }, rowOpt);
      photoLabel.append(photoInput);
      actions.append(up, down, toggle, edit, photoLabel);
      row.append(copy, actions);
      return row;
    }));
    const conflict = dialog.querySelector('[data-live="conflict"]');
    conflict.hidden = !timeline.conflicts.length;
    conflict.textContent = timeline.conflicts.length ? `要確認：${timeline.conflicts.join('／')}` : '';
    const undoButton = dialog.querySelector('[data-live="undo"]');
    undoButton.disabled = !state.history.length;
  }

  function render(options = {}) {
    const skipDialog = options === true || options?.skipDialog === true;
    if (!trip || !root) return;
    const dayKey = selectedDayKey();
    if (!dayKey || !state.days[dayKey]) {
      root.hidden = true;
      return;
    }
    state.selectedDay = dayKey;
    const timeline = buildTimeline(trip, state, dayKey);
    const active = activeItem(timeline, dateForDay(trip.startDate, dayKey));
    const dayLabel = root.querySelector('[data-live="day"]');
    const title = root.querySelector('[data-live="title"]');
    const time = root.querySelector('[data-live="time"]');
    const status = root.querySelector('[data-live="status"]');
    const route = root.querySelector('[data-live="route"]');
    const arrive = root.querySelector('[data-live="arrive"]');
    const done = root.querySelector('[data-live="done"]');
    const skip = root.querySelector('[data-live="skip"]');
    const delay = state.days[dayKey].delay.minutes;
    const phase = journeyPhase(trip);
    const isPlan = phase === 'plan';
    root.dataset.phase = phase;
    root.querySelector('[data-live="phase"]').textContent = phase === 'plan' ? '出発前の確認' : phase === 'recap' ? '旅の振り返り' : '旅行中';
    const recapButton = root.querySelector('[data-live="recap"]');
    recapButton.textContent = '旅の記録を作成';
    recapButton.hidden = isPlan;
    root.querySelector('[data-live="memo"]').hidden = isPlan;
    root.querySelector('[data-live="cost"]').hidden = !document.getElementById('btn-expenses');
    dayLabel.textContent = `${dayNumber(dayKey)}日目 · ${trip.dayLabels?.[dayKey] || ''}`;
    if (!active) {
      title.textContent = '今日の予定は完了しました';
      time.textContent = '全行程完了';
      status.textContent = '実際に回った記録は、この端末に保存されています。';
      route.hidden = true; arrive.hidden = true; done.hidden = true; skip.hidden = true;
    } else {
      title.textContent = active.card.title;
      time.textContent = active.time.label || '時刻未定';
      status.textContent = active.status === 'arrived'
        ? '到着済みです。楽しんだら「完了」をタップしてください。'
        : delay ? `${delay}分の遅れを反映中（固定予定は維持）` : '公開旅程を元に、この端末で柔軟に調整できます。';
      const url = routeForCard(active.card);
      route.hidden = !url;
      route.textContent = isPlan ? '地図を確認' : 'ナビ開始';
      if (url) route.href = url;
      arrive.hidden = isPlan || active.status === 'arrived';
      done.hidden = isPlan; skip.hidden = isPlan;
      arrive.dataset.cardId = active.card.cardId;
      done.dataset.cardId = active.card.cardId;
      skip.dataset.cardId = active.card.cardId;
      if (isPlan) status.textContent = '最初の予定 · 順番調整や立ち寄り追加もできます';
    }
    root.querySelector('[data-live="delay-badge"]').hidden = !delay;
    root.querySelector('[data-live="delay-badge"]').textContent = delay ? `+${delay}分` : '';
    renderNetworkState();
    renderCards(timeline);
    if (!skipDialog) renderDialog(timeline);
  }

  function bind() {
    bindings?.abort();
    bindings = new AbortController();
    const options = { signal: bindings.signal };
    root.querySelector('[data-live="arrive"]').addEventListener('click', event => setStatus(event.currentTarget.dataset.cardId, 'arrived'), options);
    root.querySelector('[data-live="done"]').addEventListener('click', event => setStatus(event.currentTarget.dataset.cardId, 'done'), options);
    root.querySelector('[data-live="skip"]').addEventListener('click', event => setStatus(event.currentTarget.dataset.cardId, 'skipped'), options);
    root.querySelector('[data-live="today"]').addEventListener('click', () => openDay(selectedDayKey()), options);
    root.querySelector('[data-live="plan"]').addEventListener('click', () => {
      if (!dialog) return;
      if (!dialog.open) dialog.showModal();
      renderDialog(buildTimeline(trip, state, selectedDayKey()), { forceList: true });
    }, options);
    root.querySelector('[data-live="memo"]').addEventListener('click', openActiveMemo, options);
    root.querySelector('[data-live="cost"]').addEventListener('click', openCosts, options);
    root.querySelector('[data-live="recap"]').addEventListener('click', openRecap, options);
    dialog.querySelector('[data-live="close"]').addEventListener('click', () => dialog.close(), options);
    dialog.querySelector('[data-live="day-select"]').addEventListener('change', event => {
      state.selectedDay = event.target.value;
      persist(); render();
    }, options);
    dialog.querySelectorAll('[data-live-delay]').forEach(button => button.addEventListener('click', () => setDelay(Number(button.dataset.liveDelay)), options));
    dialog.querySelector('[data-live="undo"]').addEventListener('click', undo, options);
    dialog.querySelector('[data-live="reset"]').addEventListener('click', resetDay, options);
    dialog.querySelector('[data-live="add-stop-form"]').addEventListener('submit', event => {
      event.preventDefault();
      addStop(event.currentTarget);
    }, options);
    dialog.querySelector('[data-live="timeline-file"]').addEventListener('change', event => {
      const output = dialog.querySelector('[data-live="timeline-result"]');
      importTimeline(event.target.files?.[0], output).finally(() => { event.target.value = ''; });
    }, options);
    const backgroundRender = () => render({ skipDialog: true });
    window.addEventListener('online', backgroundRender, options);
    window.addEventListener('offline', backgroundRender, options);
    window.addEventListener('pageshow', backgroundRender, options);
    window.addEventListener('shiori-ledger-access', handleLedgerAccess, options);
    document.addEventListener('visibilitychange', backgroundRender, options);
  }

  function activate(nextTrip) {
    activationGen++;
    trip = nextTrip;
    root = document.getElementById('live-itinerary');
    dialog = document.getElementById('live-plan-dialog');
    if (!root || !dialog) return;
    state = normalizeState(trip, readJson(stateKey(trip.tripId), null) || readJson(legacyStateKey(trip.tripId), null));
    syncOffline = window.currentLedgerAccess?.live === false && window.currentLedgerAccess?.reason === 'offline';
    const legacy = document.getElementById('legacy-now-body');
    if (legacy) legacy.hidden = true;
    root.hidden = false;
    bind();
    render();
    if (timer) clearInterval(timer);
    timer = setInterval(() => render({ skipDialog: true }), 30000);
  }

  function deactivate() {
    activationGen++;
    listBindings?.abort();
    listBindings = null;
    bindings?.abort();
    bindings = null;
    if (dialog?.open) dialog.close();
    if (timer) clearInterval(timer);
    if (timelineWorker) { timelineWorker.terminate(); timelineWorker = null; }
    timer = null;
    syncOffline = false;
    document.querySelectorAll('.j-card[data-card-id]').forEach(card => card.classList.remove('live-done', 'live-skipped', 'live-arrived'));
    const legacy = document.getElementById('legacy-now-body');
    if (legacy) legacy.hidden = false;
    if (root) root.hidden = true;
    trip = null; state = null; root = null; dialog = null;
  }

  return {
    activate,
    deactivate,
    render,
    getState: () => safeCopy(state),
    buildRecap: () => trip && state ? buildJourneyRecap(trip, state) : null
  };
}
