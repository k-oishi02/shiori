export function isGoogleMapsUrl(value) {
  if (typeof value !== 'string') return false;
  if (!value || value.length > 2048) return false;
  if (value.trim() !== value) return false;
  if (/\s/.test(value)) return false;
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  if (value.includes('\\')) return false;

  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;

  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (host === 'maps.app.goo.gl') {
    return /^\/[a-zA-Z0-9]+$/.test(path);
  }
  if (host === 'goo.gl') {
    return /^\/maps\/[a-zA-Z0-9]+$/.test(path);
  }
  if (
    host === 'www.google.com' ||
    host === 'google.com' ||
    host === 'www.google.co.jp' ||
    host === 'google.co.jp'
  ) {
    return path === '/maps' || path.startsWith('/maps/');
  }
  if (host === 'maps.google.com' || host === 'maps.google.co.jp') {
    return path === '/' || path === '' || path === '/maps' || path.startsWith('/maps/');
  }
  return false;
}

function buildSafeSearchUrl(query) {
  if (typeof query !== 'string' || !query) return '';
  if (/[\x00-\x1f\x7f]/.test(query)) return '';
  try {
    const encoded = encodeURIComponent(query);
    const url = `https://www.google.com/maps/search/?api=1&query=${encoded}`;
    return url.length <= 2048 ? url : '';
  } catch {
    return '';
  }
}

function buildSafeRouteUrl(origin, destination) {
  if (typeof destination !== 'string' || !destination) return '';
  if (/[\x00-\x1f\x7f]/.test(destination)) return '';
  if (!origin) {
    return buildSafeSearchUrl(destination);
  }
  if (typeof origin !== 'string' || /[\x00-\x1f\x7f]/.test(origin)) return '';
  try {
    const encOrig = encodeURIComponent(origin);
    const encDest = encodeURIComponent(destination);
    const url = `https://www.google.com/maps/dir/?api=1&origin=${encOrig}&destination=${encDest}`;
    return url.length <= 2048 ? url : '';
  } catch {
    return '';
  }
}

function sanitizeSearchQuery(text) {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 300) return '';
  if (/[\x00-\x1f\x7f]/.test(text)) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:|^(\/\/)/.test(trimmed)) return '';
  if (isGoogleMapsUrl(text)) return '';
  if (!buildSafeSearchUrl(trimmed)) return '';
  return trimmed;
}

export function validateMapFields(source, { allowLegacy = true } = {}) {
  const errors = [];
  if (!source || typeof source !== 'object') return errors;

  const { mapQuery, mapUrl } = source;

  if (mapQuery !== undefined && typeof mapQuery !== 'string') {
    errors.push('検索語（mapQuery）は文字列で指定してください。');
  }
  if (mapUrl !== undefined && typeof mapUrl !== 'string') {
    errors.push('共有URL（mapUrl）は文字列で指定してください。');
  }

  const rawQuery = typeof mapQuery === 'string' ? mapQuery : '';
  const rawUrl = typeof mapUrl === 'string' ? mapUrl : '';

  if (rawQuery !== '') {
    const isUrl = isGoogleMapsUrl(rawQuery);
    if (isUrl) {
      if (allowLegacy) {
        if (rawUrl !== '' && rawUrl !== rawQuery) {
          errors.push('検索語と共有URLの両方に異なるURLが指定されており曖昧です。');
        }
      } else {
        errors.push('検索語にURLは指定できません。');
      }
    } else {
      if (rawQuery.trim().length > 300) {
        errors.push('検索語は300文字以内で指定してください。');
      }
      if (/[\x00-\x1f\x7f]/.test(rawQuery)) {
        errors.push('検索語に無効な制御文字が含まれています。');
      }
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:|^(\/\/)/.test(rawQuery.trim())) {
        errors.push('検索語にURLやスキームを含む文字列は指定できません。');
      } else if (rawQuery.trim() !== '') {
        const testUrl = buildSafeSearchUrl(rawQuery.trim());
        if (!testUrl) {
          errors.push('検索語が長すぎるか無効な文字が含まれているためGoogle Maps URLを生成できません。');
        }
      }
    }
  }

  if (rawUrl !== '') {
    if (!isGoogleMapsUrl(rawUrl)) {
      errors.push('有効なGoogle Mapsの共有URLを指定してください。');
    }
  }

  return errors;
}

export function resolveMapFields(source) {
  if (!source || typeof source !== 'object') {
    return { mapQuery: '', mapUrl: '' };
  }

  const rawUrl = typeof source.mapUrl === 'string' ? source.mapUrl : '';
  const rawQuery = typeof source.mapQuery === 'string' ? source.mapQuery : '';

  let finalUrl = '';
  let finalQuery = '';

  if (rawUrl !== '' && isGoogleMapsUrl(rawUrl)) {
    finalUrl = rawUrl;
  }

  if (rawQuery !== '') {
    if (isGoogleMapsUrl(rawQuery)) {
      if (!finalUrl) {
        finalUrl = rawQuery;
      }
    } else {
      const sanitized = sanitizeSearchQuery(rawQuery);
      if (sanitized) {
        finalQuery = sanitized;
      }
    }
  }

  return { mapQuery: finalQuery, mapUrl: finalUrl };
}

export function mapSearchQuery(source) {
  const resolved = resolveMapFields(source);
  if (resolved.mapQuery) {
    return resolved.mapQuery;
  }
  if (source && typeof source === 'object' && typeof source.title === 'string') {
    return sanitizeSearchQuery(source.title);
  }
  return '';
}

export function mapHref(source) {
  const resolved = resolveMapFields(source);
  if (resolved.mapUrl) {
    return resolved.mapUrl;
  }
  const query = mapSearchQuery(source);
  return query ? buildSafeSearchUrl(query) : '';
}

export function mapRouteHref(origin, destination) {
  const destQuery = mapSearchQuery(destination);
  if (!destQuery) return '';
  const origQuery = mapSearchQuery(origin);
  return buildSafeRouteUrl(origQuery, destQuery);
}

export const GEOCODE_CACHE_KEY = 'shiori-geocode-cache-v1';
const GEOCODE_NOT_FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const GEOCODE_MAX_CACHE_ENTRIES = 300;
const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;

function isValidLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180;
}

export function parseCoordsFromMapUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  const atMatch = url.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lon = Number(atMatch[2]);
    if (isValidLatLon(lat, lon)) return { lat, lon };
  }
  const paramMatch = url.match(/[?&](?:q|query|ll|center)=(-?\d{1,2}(?:\.\d+)?)(?:%2C|,)(-?\d{1,3}(?:\.\d+)?)/i);
  if (paramMatch) {
    const lat = Number(paramMatch[1]);
    const lon = Number(paramMatch[2]);
    if (isValidLatLon(lat, lon)) return { lat, lon };
  }
  const dataMatch = url.match(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/);
  if (dataMatch) {
    const lat = Number(dataMatch[1]);
    const lon = Number(dataMatch[2]);
    if (isValidLatLon(lat, lon)) return { lat, lon };
  }
  return null;
}

export function extractCardCoords(card) {
  if (!card || typeof card !== 'object') return null;
  const rawLat = card.lat;
  const rawLon = card.lon;
  if (rawLat !== undefined && rawLat !== null && rawLat !== '' && rawLon !== undefined && rawLon !== null && rawLon !== '') {
    const lat = Number(rawLat);
    const lon = Number(rawLon);
    if (isValidLatLon(lat, lon)) return { lat, lon };
  }
  return parseCoordsFromMapUrl(card.mapUrl || card.mapQuery || '');
}

export function extractTripRegionBias(trip) {
  const locs = Object.values(trip?.weatherLocations || {});
  const valid = locs
    .map(l => ({ lat: Number(l?.lat), lon: Number(l?.lon) }))
    .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && isValidLatLon(p.lat, p.lon));
  if (!valid.length) return null;
  const centerLat = valid.reduce((sum, p) => sum + p.lat, 0) / valid.length;
  const centerLon = valid.reduce((sum, p) => sum + p.lon, 0) / valid.length;
  const minLat = Math.min(...valid.map(p => p.lat));
  const maxLat = Math.max(...valid.map(p => p.lat));
  const minLon = Math.min(...valid.map(p => p.lon));
  const maxLon = Math.max(...valid.map(p => p.lon));
  const margin = 0.6;
  const viewbox = [
    (minLon - margin).toFixed(4),
    (maxLat + margin).toFixed(4),
    (maxLon + margin).toFixed(4),
    (minLat - margin).toFixed(4)
  ].join(',');
  return { centerLat, centerLon, viewbox };
}

export function buildDayRouteUrl(cards = []) {
  const list = Array.isArray(cards) ? cards : [];
  const queries = [];
  for (const card of list) {
    const q = mapSearchQuery(card);
    if (!q) continue;
    if (queries.length === 0 || queries[queries.length - 1] !== q) queries.push(q);
  }
  if (queries.length === 0) return '';
  if (queries.length === 1) return buildSafeSearchUrl(queries[0]);
  const origin = queries[0];
  const destination = queries[queries.length - 1];
  let waypoints = queries.slice(1, -1).slice(0, 9);
  while (true) {
    let url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
    if (waypoints.length > 0) {
      url += `&waypoints=${waypoints.map(encodeURIComponent).join('%7C')}`;
    }
    if (url.length <= 2048 || waypoints.length === 0) {
      return url.length <= 2048 ? url : '';
    }
    waypoints = waypoints.slice(0, -1);
  }
}

export function latLonToWorldPixel(lat, lon, zoom) {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, Number(lat)));
  const rad = (clampedLat * Math.PI) / 180;
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((Number(lon) + 180) / 360) * scale;
  const y = (0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI)) * scale;
  return { x, y };
}

function worldPixelToLatLon(x, y, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {
    lat: Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)),
    lon: Math.max(-180, Math.min(180, lon))
  };
}

export function computeMapViewport(points = [], width = 560, height = 280, options = {}) {
  const { minZoom = 5, maxZoom = 16, padding = 44, zoomOverride = null, centerOverride = null } = options;
  const valid = (Array.isArray(points) ? points : []).filter(p => p && isValidLatLon(Number(p.lat), Number(p.lon)));
  if (!valid.length) return null;

  const w = Math.max(120, Number(width) || 560);
  const h = Math.max(120, Number(height) || 280);
  const lats = valid.map(p => Number(p.lat));
  const lons = valid.map(p => Number(p.lon));
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);

  let zoom;
  if (Number.isFinite(zoomOverride)) {
    zoom = Math.max(minZoom, Math.min(maxZoom, Math.round(zoomOverride)));
  } else if (valid.length === 1) {
    zoom = Math.min(14, maxZoom);
  } else {
    const availW = Math.max(40, w - padding * 2);
    const availH = Math.max(40, h - padding * 2);
    zoom = minZoom;
    for (let z = maxZoom; z >= minZoom; z--) {
      const nw = latLonToWorldPixel(maxLat, minLon, z);
      const se = latLonToWorldPixel(minLat, maxLon, z);
      if (Math.abs(se.x - nw.x) <= availW && Math.abs(se.y - nw.y) <= availH) {
        zoom = z;
        break;
      }
    }
  }

  const hasCenterOverride = centerOverride && isValidLatLon(Number(centerOverride.lat), Number(centerOverride.lon));
  const centerLat = hasCenterOverride ? Number(centerOverride.lat) : (minLat + maxLat) / 2;
  const centerLon = hasCenterOverride ? Number(centerOverride.lon) : (minLon + maxLon) / 2;
  const centerWorld = latLonToWorldPixel(centerLat, centerLon, zoom);
  const originX = centerWorld.x - w / 2;
  const originY = centerWorld.y - h / 2;

  const tileCount = Math.pow(2, zoom);
  const minTx = Math.floor(originX / TILE_SIZE);
  const maxTx = Math.floor((originX + w) / TILE_SIZE);
  const minTy = Math.max(0, Math.floor(originY / TILE_SIZE));
  const maxTy = Math.min(tileCount - 1, Math.floor((originY + h) / TILE_SIZE));
  const tiles = [];
  for (let tx = minTx; tx <= maxTx; tx++) {
    const wrappedX = ((tx % tileCount) + tileCount) % tileCount;
    for (let ty = minTy; ty <= maxTy; ty++) {
      tiles.push({
        z: zoom,
        x: wrappedX,
        y: ty,
        left: tx * TILE_SIZE - originX,
        top: ty * TILE_SIZE - originY,
        url: `https://cyberjapandata.gsi.go.jp/xyz/pale/${zoom}/${wrappedX}/${ty}.png`
      });
    }
  }

  const markers = valid.map(p => {
    const wp = latLonToWorldPixel(Number(p.lat), Number(p.lon), zoom);
    return { ...p, px: wp.x - originX, py: wp.y - originY };
  });

  return { centerLat, centerLon, zoom, width: w, height: h, tiles, markers };
}

function readGeocodeCache(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return {};
    const parsed = JSON.parse(storage.getItem(GEOCODE_CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeGeocodeCache(storage, cache) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return;
    const entries = Object.entries(cache);
    if (entries.length > GEOCODE_MAX_CACHE_ENTRIES) {
      entries.sort((a, b) => (Number(a[1]?.ts) || 0) - (Number(b[1]?.ts) || 0));
      const trimmed = Object.fromEntries(entries.slice(entries.length - GEOCODE_MAX_CACHE_ENTRIES));
      storage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    storage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage quota / privacy mode fallback
  }
}

function pickClosestCandidate(candidates, bias) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  if (!bias || !Number.isFinite(bias.centerLat) || !Number.isFinite(bias.centerLon)) return candidates[0];
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const dLat = c.lat - bias.centerLat;
    const dLon = c.lon - bias.centerLon;
    const dist = dLat * dLat + dLon * dLon;
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

export async function geocodeSpotQuery(query, options = {}) {
  const { bias = null, fetchImpl = globalThis.fetch, storage = globalThis.localStorage } = options;
  const clean = sanitizeSearchQuery(query);
  if (!clean) return null;

  const cache = readGeocodeCache(storage);
  const cached = cache[clean];
  if (cached && typeof cached === 'object') {
    if (isValidLatLon(Number(cached.lat), Number(cached.lon))) {
      return { lat: Number(cached.lat), lon: Number(cached.lon) };
    }
    if (cached.notFound && Date.now() - (Number(cached.ts) || 0) < GEOCODE_NOT_FOUND_TTL_MS) {
      return null;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (typeof fetchImpl !== 'function') return null;

  let hit = null;

  // Step A: Geospatial Information Authority of Japan (GSI) AddressSearch
  try {
    const gsiRes = await fetchImpl(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(clean)}`);
    if (gsiRes?.ok) {
      const data = await gsiRes.json();
      const candidates = (Array.isArray(data) ? data : [])
        .map(f => {
          const coords = f?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) return null;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          return isValidLatLon(lat, lon) ? { lat, lon } : null;
        })
        .filter(Boolean);
      hit = pickClosestCandidate(candidates, bias);
    }
  } catch {
    // Fallback to Nominatim below
  }

  // Step B: Nominatim fallback when GSI returns empty
  if (!hit) {
    try {
      let nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=3&countrycodes=jp&q=${encodeURIComponent(clean)}`;
      if (bias?.viewbox) nomUrl += `&viewbox=${encodeURIComponent(bias.viewbox)}`;
      const nomRes = await fetchImpl(nomUrl, { headers: { Accept: 'application/json' } });
      if (nomRes?.ok) {
        const data = await nomRes.json();
        const candidates = (Array.isArray(data) ? data : [])
          .map(item => {
            const lat = Number(item?.lat);
            const lon = Number(item?.lon);
            return isValidLatLon(lat, lon) ? { lat, lon } : null;
          })
          .filter(Boolean);
        hit = pickClosestCandidate(candidates, bias);
      }
    } catch {
      return null;
    }
  }

  cache[clean] = hit ? { lat: hit.lat, lon: hit.lon, ts: Date.now() } : { notFound: true, ts: Date.now() };
  writeGeocodeCache(storage, cache);
  return hit;
}

export function renderInteractiveRouteMap(container, { trip, dayKey = 'day1', cards = [], onSelectCard, onNavigateCard } = {}) {
  if (!container || typeof document === 'undefined') {
    return { highlightCard() {}, destroy() {} };
  }
  const safeCards = Array.isArray(cards) ? cards : [];
  const bias = extractTripRegionBias(trip);
  let destroyed = false;
  let zoomOverride = null;
  let centerOverride = null;
  let selectedCardId = safeCards[0]?.cardId || '';
  const resolvedPoints = [];
  const unresolvedCards = [];

  container.replaceChildren();
  const root = document.createElement('div');
  root.className = 'route-map-widget';
  root.dataset.dayKey = String(dayKey || 'day1');

  const statusEl = document.createElement('div');
  statusEl.className = 'route-map-status';
  statusEl.textContent = safeCards.length ? `スポットの位置を読み込み中… (0/${safeCards.length})` : '表示するスポットがありません。';

  const viewportEl = document.createElement('div');
  viewportEl.className = 'route-map-viewport';
  viewportEl.setAttribute('role', 'region');
  viewportEl.setAttribute('aria-label', 'ルートマップ');

  const tilesEl = document.createElement('div');
  tilesEl.className = 'route-map-tiles';

  const svgNS = 'http://www.w3.org/2000/svg';
  const svgEl = document.createElementNS(svgNS, 'svg');
  svgEl.setAttribute('class', 'route-map-svg');
  const haloLine = document.createElementNS(svgNS, 'polyline');
  haloLine.setAttribute('class', 'route-map-line-halo');
  const routeLine = document.createElementNS(svgNS, 'polyline');
  routeLine.setAttribute('class', 'route-map-line');
  svgEl.append(haloLine, routeLine);

  const pinsEl = document.createElement('div');
  pinsEl.className = 'route-map-pins';

  const controlsEl = document.createElement('div');
  controlsEl.className = 'route-map-controls';
  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'route-map-ctrl-btn';
  zoomInBtn.setAttribute('aria-label', '拡大');
  zoomInBtn.textContent = '+';
  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'route-map-ctrl-btn';
  zoomOutBtn.setAttribute('aria-label', '縮小');
  zoomOutBtn.textContent = '−';
  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'route-map-ctrl-btn route-map-ctrl-fit';
  fitBtn.setAttribute('aria-label', '全体を表示');
  fitBtn.textContent = '全体';
  controlsEl.append(zoomInBtn, zoomOutBtn, fitBtn);

  viewportEl.append(tilesEl, svgEl, pinsEl, controlsEl);

  const focusEl = document.createElement('div');
  focusEl.className = 'route-map-focus';
  focusEl.hidden = true;
  const focusInfo = document.createElement('div');
  focusInfo.className = 'route-map-focus-info';
  const focusTitle = document.createElement('strong');
  const focusMeta = document.createElement('span');
  focusInfo.append(focusTitle, focusMeta);
  const focusActions = document.createElement('div');
  focusActions.className = 'route-map-focus-actions';
  focusEl.append(focusInfo, focusActions);

  const footerEl = document.createElement('div');
  footerEl.className = 'route-map-footer';
  const attrEl = document.createElement('span');
  attrEl.className = 'route-map-attr';
  attrEl.textContent = '地図: 国土地理院（淡色地図）';
  footerEl.append(attrEl);
  const fullRouteUrl = buildDayRouteUrl(safeCards);
  if (fullRouteUrl) {
    const routeLink = document.createElement('a');
    routeLink.href = fullRouteUrl;
    routeLink.target = '_blank';
    routeLink.rel = 'noopener noreferrer';
    routeLink.className = 'route-map-full-link';
    routeLink.textContent = 'Googleマップで全ルート ↗';
    footerEl.append(routeLink);
  }

  const unresolvedEl = document.createElement('div');
  unresolvedEl.className = 'route-map-unresolved';
  unresolvedEl.hidden = true;

  root.append(statusEl, viewportEl, focusEl, footerEl, unresolvedEl);
  container.append(root);

  let lastViewport = null;

  function renderFocus() {
    const targetCard = safeCards.find(c => c.cardId === selectedCardId) || resolvedPoints[0]?.card;
    if (!targetCard) {
      focusEl.hidden = true;
      return;
    }
    const idx = safeCards.findIndex(c => c.cardId === targetCard.cardId);
    const num = String((idx >= 0 ? idx : 0) + 1).padStart(2, '0');
    focusTitle.textContent = `${num} ${targetCard.title || 'スポット'}`;
    focusMeta.textContent = targetCard.time || targetCard.badge || '';
    focusActions.replaceChildren();
    if (typeof onSelectCard === 'function' && targetCard.cardId) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'route-map-action-btn';
      jumpBtn.textContent = 'カードへ移動';
      jumpBtn.addEventListener('click', () => onSelectCard(targetCard.cardId));
      focusActions.append(jumpBtn);
    }
    const href = mapHref(targetCard);
    if (typeof onNavigateCard === 'function') {
      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'route-map-action-btn primary';
      navBtn.textContent = 'ナビ ↗';
      navBtn.addEventListener('click', () => onNavigateCard(targetCard));
      focusActions.append(navBtn);
    } else if (href) {
      const navLink = document.createElement('a');
      navLink.href = href;
      navLink.target = '_blank';
      navLink.rel = 'noopener noreferrer';
      navLink.className = 'route-map-action-btn primary';
      navLink.textContent = 'ナビ ↗';
      focusActions.append(navLink);
    }
    focusEl.hidden = false;
  }

  function renderUnresolved() {
    if (!unresolvedCards.length) {
      unresolvedEl.hidden = true;
      return;
    }
    unresolvedEl.replaceChildren();
    const label = document.createElement('span');
    label.textContent = '未測位: ';
    unresolvedEl.append(label);
    unresolvedCards.forEach((card, i) => {
      if (i > 0) unresolvedEl.append(document.createTextNode(' / '));
      const href = mapHref(card);
      if (href) {
        const a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = card.title || `スポット${i + 1}`;
        unresolvedEl.append(a);
      } else {
        unresolvedEl.append(document.createTextNode(card.title || `スポット${i + 1}`));
      }
    });
    unresolvedEl.hidden = false;
  }

  function renderMap() {
    if (destroyed) return;
    const width = viewportEl.clientWidth || 560;
    const height = viewportEl.clientHeight || 280;
    const ordered = [...resolvedPoints].sort((a, b) => a.order - b.order);
    const vp = computeMapViewport(ordered, width, height, { zoomOverride, centerOverride });
    lastViewport = vp;

    tilesEl.replaceChildren();
    pinsEl.replaceChildren();
    svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
    if (!vp) {
      haloLine.setAttribute('points', '');
      routeLine.setAttribute('points', '');
      renderFocus();
      renderUnresolved();
      return;
    }

    vp.tiles.forEach(tile => {
      const img = document.createElement('img');
      img.className = 'route-map-tile';
      img.src = tile.url;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.draggable = false;
      img.style.left = `${tile.left}px`;
      img.style.top = `${tile.top}px`;
      img.addEventListener('error', () => { img.style.opacity = '0'; });
      tilesEl.append(img);
    });

    const polyPoints = vp.markers.map(m => `${m.px.toFixed(1)},${m.py.toFixed(1)}`).join(' ');
    haloLine.setAttribute('points', vp.markers.length >= 2 ? polyPoints : '');
    routeLine.setAttribute('points', vp.markers.length >= 2 ? polyPoints : '');

    vp.markers.forEach(m => {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'route-map-pin';
      if (m.cardId === selectedCardId) pin.classList.add('active');
      pin.dataset.cardId = m.cardId;
      pin.style.left = `${m.px.toFixed(1)}px`;
      pin.style.top = `${m.py.toFixed(1)}px`;
      pin.setAttribute('aria-label', `${m.label} ${m.card?.title || ''}`);
      pin.title = m.card?.title || '';
      pin.textContent = m.label;
      pin.addEventListener('click', ev => {
        ev.stopPropagation();
        selectedCardId = m.cardId;
        pinsEl.querySelectorAll('.route-map-pin').forEach(el => {
          el.classList.toggle('active', el.dataset.cardId === selectedCardId);
        });
        renderFocus();
      });
      pinsEl.append(pin);
    });

    renderFocus();
    renderUnresolved();
  }

  zoomInBtn.addEventListener('click', () => {
    if (!lastViewport) return;
    zoomOverride = Math.min(16, lastViewport.zoom + 1);
    centerOverride = { lat: lastViewport.centerLat, lon: lastViewport.centerLon };
    renderMap();
  });
  zoomOutBtn.addEventListener('click', () => {
    if (!lastViewport) return;
    zoomOverride = Math.max(5, lastViewport.zoom - 1);
    centerOverride = { lat: lastViewport.centerLat, lon: lastViewport.centerLon };
    renderMap();
  });
  fitBtn.addEventListener('click', () => {
    zoomOverride = null;
    centerOverride = null;
    renderMap();
  });

  // Pointer drag-to-pan
  let dragStart = null;
  const onPointerDown = ev => {
    if (ev.target.closest('button, a') || !lastViewport) return;
    dragStart = {
      pointerId: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
      centerWorld: latLonToWorldPixel(lastViewport.centerLat, lastViewport.centerLon, lastViewport.zoom),
      zoom: lastViewport.zoom
    };
    viewportEl.setPointerCapture?.(ev.pointerId);
  };
  const onPointerMove = ev => {
    if (!dragStart || ev.pointerId !== dragStart.pointerId) return;
    const dx = ev.clientX - dragStart.x;
    const dy = ev.clientY - dragStart.y;
    zoomOverride = dragStart.zoom;
    centerOverride = worldPixelToLatLon(dragStart.centerWorld.x - dx, dragStart.centerWorld.y - dy, dragStart.zoom);
    renderMap();
  };
  const onPointerUp = ev => {
    if (!dragStart || ev.pointerId !== dragStart.pointerId) return;
    viewportEl.releasePointerCapture?.(ev.pointerId);
    dragStart = null;
  };
  viewportEl.addEventListener('pointerdown', onPointerDown);
  viewportEl.addEventListener('pointermove', onPointerMove);
  viewportEl.addEventListener('pointerup', onPointerUp);
  viewportEl.addEventListener('pointercancel', onPointerUp);

  // Resolve spot coordinates sequentially with instant rendering per hit
  (async () => {
    let completed = 0;
    for (let i = 0; i < safeCards.length; i++) {
      if (destroyed) return;
      const card = safeCards[i];
      const label = String(i + 1).padStart(2, '0');
      const cardId = String(card?.cardId || `idx-${i}`);
      let coords = extractCardCoords(card);
      if (!coords) {
        const query = mapSearchQuery(card);
        if (query) coords = await geocodeSpotQuery(query, { bias });
      }
      if (destroyed) return;
      completed++;
      if (coords) {
        resolvedPoints.push({ order: i, cardId, label, lat: coords.lat, lon: coords.lon, card });
        if (!selectedCardId) selectedCardId = cardId;
      } else {
        unresolvedCards.push(card);
      }
      statusEl.textContent = `スポットの位置を読み込み中… (${completed}/${safeCards.length})`;
      renderMap();
    }
    if (destroyed) return;
    if (resolvedPoints.length === 0 && safeCards.length > 0) {
      statusEl.textContent = 'オフラインまたは位置情報未取得のため、全ルートリンクをご利用ください。';
    } else {
      statusEl.hidden = true;
    }
  })();

  return {
    highlightCard(cardId) {
      if (destroyed) return;
      selectedCardId = String(cardId || '');
      pinsEl.querySelectorAll('.route-map-pin').forEach(el => {
        el.classList.toggle('active', el.dataset.cardId === selectedCardId);
      });
      renderFocus();
    },
    destroy() {
      destroyed = true;
      viewportEl.removeEventListener('pointerdown', onPointerDown);
      viewportEl.removeEventListener('pointermove', onPointerMove);
      viewportEl.removeEventListener('pointerup', onPointerUp);
      viewportEl.removeEventListener('pointercancel', onPointerUp);
    }
  };
}
