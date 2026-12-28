import { stripPlanningForPublication } from './trip-v2-core.js';
import { validateTripInput } from './draft-validation.js';
import { decodeDraftRecord } from './admin-draft-record.js';

function validateTripObject(trip, errorLabel = '旅程データ') {
  if (!trip || typeof trip !== 'object' || Array.isArray(trip)) {
    throw new Error(`${errorLabel}はオブジェクトである必要があります。`);
  }
  if (typeof trip.tripId !== 'string' || trip.tripId.trim() === '') {
    throw new Error(`${errorLabel}に有効な tripId が含まれていません。`);
  }
}

function validatePlanningObject(planning, errorLabel = '計画データ') {
  if (!planning || typeof planning !== 'object' || Array.isArray(planning)) {
    throw new Error(`${errorLabel}はオブジェクトである必要があります。`);
  }
  if (!Array.isArray(planning.candidates)) {
    throw new Error(`${errorLabel}の候補一覧（candidates）は配列である必要があります。`);
  }
  if (typeof planning.notes !== 'string') {
    throw new Error(`${errorLabel}のメモ（notes）は文字列である必要があります。`);
  }
  for (let i = 0; i < planning.candidates.length; i++) {
    const c = planning.candidates[i];
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      throw new Error(`${errorLabel}の候補[${i}]が不正な形式です（オブジェクトが必要です）。`);
    }
  }
}

export function buildTripExport(trip) {
  validateTripObject(trip, '旅程データ');
  const errors = validateTripInput(trip);
  if (errors.length) throw new Error(errors.join('\n'));
  return stripPlanningForPublication(trip);
}

export function buildAdminBackup(trip, planning) {
  validateTripObject(trip, '旅程データ');
  validatePlanningObject(planning, '計画データ');
  return {
    format: 'shiori-admin-backup',
    version: 1,
    trip: buildTripExport(trip),
    planning: structuredClone(planning)
  };
}

export function parseTripImport(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error('JSONの解析に失敗しました。正しいJSON形式を指定してください。');
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('インポートデータはオブジェクトである必要があります。');
  }

  if (data.format === 'shiori-draft-recovery') {
    if (data.version !== 1) throw new Error('未対応の修復ファイル形式です。');
    validateTripObject({ tripId: data.tripId });
    return { ...decodeDraftRecord(data, data.tripId), kind: 'admin-backup' };
  }
  if (data.format !== undefined || data.version !== undefined) {
    if (data.format !== 'shiori-admin-backup') {
      throw new Error('未知のバックアップ形式です。');
    }
    if (data.version !== 1) {
      throw new Error('サポートされていないバックアップバージョンです（version 1 のみ対応）。');
    }
    validateTripObject(data.trip, 'バックアップ内の旅程データ');
    if (
      data.trip.planning !== undefined ||
      data.trip.candidates !== undefined ||
      data.trip.planningJson !== undefined
    ) {
      throw new Error('バックアップ内の旅程データに非公開の計画フィールドが含まれています。');
    }
    validatePlanningObject(data.planning, 'バックアップ内の計画データ');

    return {
      trip: structuredClone(data.trip),
      planning: structuredClone(data.planning),
      kind: 'admin-backup'
    };
  }

  validateTripObject(data, '旅程データ');

  if (data.planning !== undefined) {
    if (data.candidates !== undefined || data.planningJson !== undefined) {
      throw new Error('形式が曖昧な計画データが含まれているためインポートできません。');
    }
    validatePlanningObject(data.planning, 'レガシー計画データ');
    const tripCopy = structuredClone(data);
    delete tripCopy.planning;
    return {
      trip: tripCopy,
      planning: structuredClone(data.planning),
      kind: 'legacy-admin-backup'
    };
  }

  if (data.candidates !== undefined || data.planningJson !== undefined) {
    throw new Error('形式が曖昧な計画データが含まれているためインポートできません。');
  }

  return {
    trip: structuredClone(data),
    planning: null,
    kind: 'participant'
  };
}

export const GEMINI_API_KEY_STORAGE = 'shiori-gemini-api-key-v1';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const ALLOWED_RECEIPT_CATEGORIES = ['食事', '交通', '観光', '買い物', '宿泊', 'その他'];
const ALLOWED_CARD_BADGES = new Set(['SPOT', 'GOURMET', 'CAFE', 'HOTEL', 'TRAIN', 'DRIVE']);

function safeHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 2000) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}

function padTime(hour, minute) {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function extractSmartTimeRange(text) {
  const rangeColon = text.match(/([01]?\d|2[0-3]):([0-5]\d)\s*[-–—〜~]\s*([01]?\d|2[0-3]):([0-5]\d)/);
  if (rangeColon) {
    const start = padTime(rangeColon[1], rangeColon[2]);
    const end = padTime(rangeColon[3], rangeColon[4]);
    if (start && end) return `${start} - ${end}`;
  }
  const rangeJp = text.match(/([01]?\d|2[0-3])時(?:([0-5]\d)分)?\s*[-–—〜~]\s*([01]?\d|2[0-3])時(?:([0-5]\d)分)?/);
  if (rangeJp) {
    const start = padTime(rangeJp[1], rangeJp[2] || 0);
    const end = padTime(rangeJp[3], rangeJp[4] || 0);
    if (start && end) return `${start} - ${end}`;
  }
  const single = text.match(/([01]?\d|2[0-3]):([0-5]\d)/);
  if (single) return padTime(single[1], single[2]);
  return '';
}

function inferCardBadge(text, links) {
  if (links.tabelog || /ランチ|ディナー|夕食|昼食|朝食|レストラン|居酒屋|寿司|ラーメン|餃子|焼肉|食堂|ビストロ/.test(text)) return 'GOURMET';
  if (/カフェ|喫茶|コーヒー|スタバ|ベーカリー|スイーツ|茶屋/.test(text)) return 'CAFE';
  if (links.jalan || /ホテル|旅館|宿泊|チェックイン|チェックアウト|ペンション|民宿/.test(text)) return 'HOTEL';
  if (/新幹線|JR|電車|地下鉄|駅|特急|ホーム|乗車|切符|メトロ|みなとみらい線/.test(text)) return 'TRAIN';
  if (/レンタカー|高速|IC|SA|PA|駐車場|ドライブ|給油|ガソリン|カーシェア/.test(text)) return 'DRIVE';
  return 'SPOT';
}

function inferReceiptCategory(text) {
  if (/レストラン|カフェ|コーヒー|スタバ|マクドナルド|サイゼ|ラーメン|寿司|餃子|焼肉|居酒屋|ランチ|ディナー|朝食|昼食|夕食|弁当|食品|パン|スイーツ|セブン|ローソン|ファミマ|食堂|酒場|洋食|グリル|定食|パスタ|イタリアン|フレンチ|中華|カレー|うどん|そば|蕎麦|オムライス|ハンバーグ|ステーキ|ハンバーガー|ピザ|ドリンク|茶|喫茶/.test(text)) return '食事';
  if (/JR|Suica|PASMO|ICOCA|新幹線|地下鉄|電車|バス|タクシー|Uber|GO|ETC|高速|ガソリン|ENEOS|出光|シェル|駐車|パーキング|タイムズ|レンタカー|カーシェア|東海汽船|フェリー|ANA|JAL/.test(text)) return '交通';
  if (/ホテル|旅館|宿泊|民宿|じゃらん|楽天トラベル|東横|アパ|ルートイン|チェックイン/.test(text)) return '宿泊';
  if (/入場|チケット|美術館|博物館|水族館|動物園|公園|展望|クルーズ|ツアー|アソビュー|文具女子博|テーマパーク/.test(text)) return '観光';
  if (/土産|お土産|文具|ポケセン|ポケモンセンター|ユニクロ|無印|ロフト|ハンズ|伊東屋|ルミネ|百貨店|マルイ|そごう|モール|ショップ|購入|買物|買い物|雑貨/.test(text)) return '買い物';
  return 'その他';
}

export function parseSmartCardInput(rawText = '') {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
  const urlMatches = normalized.match(/https:\/\/[^\s<>"'）」』】]+/g) || [];
  let mapUrl = '';
  let tabelog = '';
  let jalan = '';
  let asoview = '';
  let official = '';

  for (const rawUrl of urlMatches) {
    const cleaned = safeHttpsUrl(rawUrl.replace(/[.,;]+$/, ''));
    if (!cleaned) continue;
    let host = '';
    let pathName = '';
    try {
      const u = new URL(cleaned);
      host = u.hostname.toLowerCase();
      pathName = u.pathname.toLowerCase();
    } catch { continue; }
    if (!mapUrl && (host === 'maps.app.goo.gl' || (host === 'goo.gl' && pathName.startsWith('/maps/')) || ((host.includes('google.') && pathName.startsWith('/maps')) || host.startsWith('maps.google.')))) {
      mapUrl = cleaned;
    } else if (!tabelog && host.includes('tabelog.com')) {
      tabelog = cleaned;
    } else if (!jalan && host.includes('jalan.net')) {
      jalan = cleaned;
    } else if (!asoview && host.includes('asoview.com')) {
      asoview = cleaned;
    } else if (!official) {
      official = cleaned;
    }
  }

  const time = extractSmartTimeRange(normalized);
  const badge = inferCardBadge(normalized, { tabelog, jalan, asoview });

  const numberMatch = normalized.match(/予約番号[：:\s#]*([A-Za-z0-9-]{4,40})/);
  const phoneMatch = normalized.match(/0\d{1,4}-\d{1,4}-\d{3,4}/);
  const deadlineMatch = normalized.match(/キャンセル[^\n。]{0,30}/);
  const nameMatch = normalized.match(/(?:予約名義|予約者|お名前)[：:\s]*([^\n]{1,40})/);
  const lines = normalized.split('\n').map(l => l.trim()).filter(Boolean);
  const noteLine = lines.find(l => /集合|受付|入場|当日券|再入場|駐車場/.test(l) && !/^https:\/\//.test(l)) || '';
  const reservation = {
    number: numberMatch ? numberMatch[1].trim() : '',
    phone: phoneMatch ? phoneMatch[0].trim() : '',
    deadline: deadlineMatch ? deadlineMatch[0].trim().slice(0, 40) : '',
    name: nameMatch ? nameMatch[1].trim().slice(0, 120) : '',
    note: noteLine ? noteLine.slice(0, 240) : ''
  };

  const addrMatch = normalized.match(/(?:住所|場所|会場|所在地)[：:\s]*([^\n]{2,120})/);
  const nonMetaLines = lines.filter(l => {
    if (/^https?:\/\//.test(l)) return false;
    if (/^(?:予約番号|予約名義|予約者|お名前|電話|TEL|住所|場所|会場|所在地|キャンセル|日時|時間|URL)[：:]/i.test(l)) return false;
    return true;
  });
  let title = '';
  if (nonMetaLines.length > 0) {
    title = nonMetaLines[0]
      .replace(/^【[^】]*】\s*/, '')
      .replace(/^[・•\-*■◆●▶▷]\s*/, '')
      .replace(/^(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*[-–—〜~]\s*(?:[01]?\d|2[0-3]):[0-5]\d)?\s*/, '')
      .replace(/https?:\/\/\S+/g, '')
      .trim()
      .slice(0, 120);
  }
  const mapQuery = (addrMatch ? addrMatch[1].trim() : title).slice(0, 300);
  const descCandidates = nonMetaLines.slice(1).map(l => l.replace(/https?:\/\/\S+/g, '').trim()).filter(Boolean);
  const desc = descCandidates.join(' / ').slice(0, 75);

  return {
    title,
    time,
    badge,
    desc,
    mapQuery,
    mapUrl,
    official,
    tabelog,
    jalan,
    asoview,
    reservation
  };
}

export function parseSmartReceiptInput(rawText = '') {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
  let amount = 0;

  const totalMatch = normalized.match(/(?:合計|お買上|支払|請求|決済|小計|総額|計)[^\d¥￥]{0,10}(?:¥|￥)?\s*([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{1,6})\s*円?/);
  if (totalMatch) {
    const parsed = Number(totalMatch[1].replace(/,/g, ''));
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 10000000) amount = parsed;
  }

  if (!amount) {
    const yenCandidates = [];
    const re = /(?:[¥￥]\s*([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,6})|([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,6})\s*円)/g;
    let m;
    while ((m = re.exec(normalized)) !== null) {
      const val = Number((m[1] || m[2]).replace(/,/g, ''));
      if (Number.isInteger(val) && val > 0 && val < 10000000) yenCandidates.push(val);
    }
    if (yenCandidates.length > 0) {
      amount = Math.max(...yenCandidates);
    }
  }

  const lines = normalized.split('\n').map(l => l.trim()).filter(Boolean);
  if (!amount && lines.length === 1) {
    const plain = lines[0].replace(/,/g, '').match(/\b([1-9]\d{1,6})\b/);
    if (plain) {
      const val = Number(plain[1]);
      if (val > 0 && val < 10000000) amount = val;
    }
  }

  const category = inferReceiptCategory(normalized);
  const storeMatch = normalized.match(/(?:利用先|店舗|加盟店|店名)[：:\s]*([^\n]{1,40})/);
  let note = storeMatch ? storeMatch[1].trim() : '';
  if (!note) {
    const candidate = lines.find(l => {
      if (/^https?:\/\//.test(l)) return false;
      if (/^\d{4}[\/\-年]\d{1,2}[\/\-月]\d{1,2}/.test(l)) return false;
      if (/^(?:合計|小計|お釣|預り|消費税|内税|対象|登録番号|TEL|電話|¥|￥|\d)/i.test(l)) return false;
      if (/^[¥￥]?\s*[\d,]+\s*円?$/.test(l)) return false;
      return true;
    }) || '';
    note = candidate.replace(/https?:\/\/\S+/g, '').trim();
  }
  note = note.slice(0, 40);

  return { amount, category, note };
}

function parseGeminiJsonText(payload) {
  const txt = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!txt) return null;
  const cleaned = txt.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

export async function extractCardWithGemini(rawText = '', options = {}) {
  const { apiKey = '', imageBase64 = '', imageMimeType = 'image/jpeg', fetchImpl = globalThis.fetch } = options;
  const fallback = parseSmartCardInput(rawText);
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || (typeof navigator !== 'undefined' && navigator.onLine === false) || typeof fetchImpl !== 'function') {
    return { data: fallback, source: 'local' };
  }

  const parts = [{
    text: [
      '日本の旅行予約メール・店舗メモ・スクリーンショットから予定カード情報をJSONで抽出してください。',
      '出力キー: title(最大120文字), time(HH:MM または HH:MM - HH:MM), badge(SPOT/GOURMET/CAFE/HOTEL/TRAIN/DRIVEのいずれか), desc(75文字以内), mapQuery, mapUrl, official, tabelog, jalan, asoview, reservation({number,name,phone,deadline,note})。不明は空文字。',
      rawText ? `入力テキスト:\n${String(rawText).slice(0, 4000)}` : ''
    ].filter(Boolean).join('\n\n')
  }];
  if (imageBase64) {
    parts.push({ inlineData: { mimeType: imageMimeType || 'image/jpeg', data: String(imageBase64) } });
  }

  try {
    const res = await fetchImpl(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
      })
    });
    if (!res?.ok) return { data: fallback, source: 'local' };
    const ai = parseGeminiJsonText(await res.json());
    if (!ai) return { data: fallback, source: 'local' };

    const aiRes = (ai.reservation && typeof ai.reservation === 'object') ? ai.reservation : {};
    const merged = {
      title: String(ai.title || fallback.title || '').trim().slice(0, 120),
      time: String(ai.time || fallback.time || '').trim().slice(0, 17),
      badge: ALLOWED_CARD_BADGES.has(String(ai.badge || '').toUpperCase()) ? String(ai.badge).toUpperCase() : fallback.badge,
      desc: String(ai.desc || fallback.desc || '').trim().slice(0, 75),
      mapQuery: String(ai.mapQuery || fallback.mapQuery || '').trim().slice(0, 300),
      mapUrl: safeHttpsUrl(ai.mapUrl) || fallback.mapUrl,
      official: safeHttpsUrl(ai.official) || fallback.official,
      tabelog: safeHttpsUrl(ai.tabelog) || fallback.tabelog,
      jalan: safeHttpsUrl(ai.jalan) || fallback.jalan,
      asoview: safeHttpsUrl(ai.asoview) || fallback.asoview,
      reservation: {
        number: String(aiRes.number || fallback.reservation.number || '').trim().slice(0, 120),
        name: String(aiRes.name || fallback.reservation.name || '').trim().slice(0, 120),
        phone: String(aiRes.phone || fallback.reservation.phone || '').trim().slice(0, 40),
        deadline: String(aiRes.deadline || fallback.reservation.deadline || '').trim().slice(0, 40),
        note: String(aiRes.note || fallback.reservation.note || '').trim().slice(0, 240)
      }
    };
    return { data: merged, source: 'gemini' };
  } catch {
    return { data: fallback, source: 'local' };
  }
}

export async function extractReceiptWithGemini(options = {}) {
  const { rawText = '', imageBase64 = '', imageMimeType = 'image/jpeg', apiKey = '', fetchImpl = globalThis.fetch } = options;
  const fallback = parseSmartReceiptInput(rawText);
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || (typeof navigator !== 'undefined' && navigator.onLine === false) || typeof fetchImpl !== 'function') {
    return { data: fallback, source: 'local' };
  }

  const parts = [{
    text: [
      '日本のレシート写真や決済通知テキストから、割り勘登録用の金額・カテゴリ・店名をJSONで抽出してください。',
      '出力キー: amount(正の整数円、不明は0), category("食事"|"交通"|"観光"|"買い物"|"宿泊"|"その他"), note(店名や内容、最大40文字)。',
      rawText ? `入力テキスト:\n${String(rawText).slice(0, 2000)}` : ''
    ].filter(Boolean).join('\n\n')
  }];
  if (imageBase64) {
    parts.push({ inlineData: { mimeType: imageMimeType || 'image/jpeg', data: String(imageBase64) } });
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : null;
  try {
    const res = await fetchImpl(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
      })
    });
    if (!res?.ok) return { data: fallback, source: 'local' };
    const ai = parseGeminiJsonText(await res.json());
    if (!ai) return { data: fallback, source: 'local' };

    const aiAmount = Number(ai.amount);
    const amount = Number.isInteger(aiAmount) && aiAmount > 0 && aiAmount < 10000000 ? aiAmount : fallback.amount;
    const category = ALLOWED_RECEIPT_CATEGORIES.includes(ai.category) ? ai.category : fallback.category;
    const note = String(ai.note || fallback.note || '').trim().slice(0, 40);
    return { data: { amount, category, note }, source: 'gemini' };
  } catch {
    return { data: fallback, source: 'local' };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export const ATMOSPHERE_PRESETS = Object.freeze([
  Object.freeze({ id: 'classic', label: 'Classic', desc: '標準セージ', accent: '#356b68', bg: 'linear-gradient(135deg,#f7f6f2,#e9e7e0)', ink: '#242a28' }),
  Object.freeze({ id: 'ocean', label: 'Ocean', desc: '海・横浜ブルー', accent: '#1976d2', bg: 'linear-gradient(135deg,#f2f8fc,#dcf0f8)', ink: '#192733' }),
  Object.freeze({ id: 'autumn', label: 'Autumn', desc: '紅葉・ウォーム', accent: '#c44f24', bg: 'linear-gradient(135deg,#fcf8f3,#efe4d4)', ink: '#2b221d' }),
  Object.freeze({ id: 'islands', label: 'Islands', desc: '島・瀬戸内', accent: '#2e7d6b', bg: 'linear-gradient(135deg,#f5faf8,#e0efe9)', ink: '#1c2e28' }),
  Object.freeze({ id: 'night', label: 'Night', desc: '夜景・インディゴ', accent: '#4338ca', bg: 'linear-gradient(135deg,#f3f5fc,#e2e8f8)', ink: '#1e2438' })
]);

function formatMinHHMM(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function shiftCardTimeRange(timeStr, deltaMinutes) {
  const raw = String(timeStr || '').trim();
  const delta = Number(deltaMinutes);
  if (!raw || !Number.isFinite(delta) || delta === 0) return null;

  const rangeMatch = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)\s*[-–—〜~]\s*([01]?\d|2[0-3]):([0-5]\d)$/);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]) * 60 + Number(rangeMatch[2]) + delta;
    const end = Number(rangeMatch[3]) * 60 + Number(rangeMatch[4]) + delta;
    if (start < 0 || end < 0 || end >= 1440 || start >= end) return null;
    return `${formatMinHHMM(start)} - ${formatMinHHMM(end)}`;
  }

  const singleMatch = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (singleMatch) {
    const next = Number(singleMatch[1]) * 60 + Number(singleMatch[2]) + delta;
    if (next < 0 || next >= 1440) return null;
    return formatMinHHMM(next);
  }
  return null;
}

export function applyQuickCardAction(trip, dayKey, index, action) {
  const sourceCards = trip?.days?.[dayKey];
  if (!Array.isArray(sourceCards) || index < 0 || index >= sourceCards.length) {
    return { error: '対象の予定カードが見つかりません。' };
  }
  const cards = sourceCards.map(c => (typeof structuredClone === 'function' ? structuredClone(c) : JSON.parse(JSON.stringify(c))));
  const card = cards[index];

  if (action === 'shift-15' || action === 'shift+15') {
    if (card.timeLocked === true) {
      return { error: '固定予定は時刻をずらせません。ロックを解除してから調整してください。' };
    }
    const delta = action === 'shift+15' ? 15 : -15;
    const shifted = shiftCardTimeRange(card.time, delta);
    if (!shifted) {
      return { error: '時刻形式が未設定または日付をまたぐため調整できません。' };
    }
    card.time = shifted;
    return { cards, message: `時刻を${delta > 0 ? '+15分' : '-15分'}調整しました（${shifted}）` };
  }

  if (action === 'toggle-lock') {
    card.timeLocked = !(card.timeLocked === true);
    return { cards, message: card.timeLocked ? '時刻を固定しました。' : '時刻ロックを解除しました。' };
  }

  if (action === 'duplicate') {
    const clone = typeof structuredClone === 'function' ? structuredClone(card) : JSON.parse(JSON.stringify(card));
    const randId = typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    clone.cardId = `card-${randId}`;
    clone.title = `${String(card.title || '予定')}（コピー）`.slice(0, 120);
    cards.splice(index + 1, 0, clone);
    return { cards, message: '予定カードを複製しました。' };
  }

  return { error: '未対応のクイック操作です。' };
}

function el(tag, className = '', content = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== '') node.textContent = content;
  return node;
}

export function buildLivePhonePreviewDom(trip, activeDayKey = 'day1', { onSelectCard } = {}) {
  const presetId = trip?.theme?.atmosphere || 'classic';
  const preset = ATMOSPHERE_PRESETS.find(p => p.id === presetId) || ATMOSPHERE_PRESETS[0];
  const shell = el('div', 'live-phone-shell');
  const notch = el('div', 'live-phone-notch');
  const screen = el('div', 'live-phone-screen');
  screen.dataset.previewAtmosphere = preset.id;
  if (screen.style && typeof screen.style.setProperty === 'function') {
    screen.style.setProperty('--preview-accent', trip?.theme?.accent || preset.accent);
    screen.style.setProperty('--preview-bg', preset.bg);
    screen.style.setProperty('--preview-ink', preset.ink);
  }

  const statusBar = el('div', 'live-phone-statusbar');
  statusBar.append(el('span', '', '9:41'), el('span', 'live-phone-brand', 'SHIORI'));

  const hero = el('header', 'live-phone-hero');
  hero.append(
    el('span', 'live-phone-badge', '旅のしおり'),
    el('h4', '', trip?.title || '新しいしおり'),
    el('p', '', trip?.catchphrase || trip?.subtitle || 'サブタイトル未設定')
  );
  const dateText = trip?.startDate && trip?.endDate
    ? (trip.startDate === trip.endDate ? trip.startDate : `${trip.startDate} — ${trip.endDate}`)
    : (trip?.startDate || '日程未設定');
  hero.append(el('small', '', dateText));

  const dayBox = el('div', 'live-phone-day');
  const dayLabel = trip?.dayLabels?.[activeDayKey] || activeDayKey.toUpperCase();
  const daySetting = trip?.daySettings?.[activeDayKey] || {};
  dayBox.append(el('strong', '', dayLabel));
  if (daySetting.departureTime || daySetting.note) {
    dayBox.append(el('small', '', [daySetting.departureTime ? `${daySetting.departureTime}発` : '', daySetting.note || ''].filter(Boolean).join(' · ')));
  }

  const list = el('div', 'live-phone-timeline');
  const cards = Array.isArray(trip?.days?.[activeDayKey]) ? trip.days[activeDayKey] : [];
  if (!cards.length) {
    list.append(el('p', 'live-phone-empty', '予定カードを追加するとここに即時表示されます'));
  } else {
    cards.forEach((card, index) => {
      if (index > 0 && card.travelMinutesFromPrevious) {
        list.append(el('div', 'live-phone-transit', `移動 約${card.travelMinutesFromPrevious}分`));
      }
      const btn = el('button', 'live-phone-card');
      btn.type = 'button';
      if (typeof onSelectCard === 'function') {
        btn.addEventListener('click', () => onSelectCard(index));
      }
      const top = el('div', 'live-phone-card-top');
      top.append(
        el('span', 'live-phone-num', String(index + 1).padStart(2, '0')),
        el('time', '', card.time || '時刻未定'),
        el('span', 'live-phone-cat', card.badge || 'SPOT')
      );
      if (card.timeLocked) top.append(el('span', 'live-phone-lock', '🔒'));
      btn.append(top, el('strong', 'live-phone-card-title', card.title || 'タイトル未設定'));
      if (card.desc) btn.append(el('p', 'live-phone-card-desc', card.desc));
      list.append(btn);
    });
  }

  screen.append(statusBar, hero, dayBox, list);
  shell.append(notch, screen);
  return shell;
}
