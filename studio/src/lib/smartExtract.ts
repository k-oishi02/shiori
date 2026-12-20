import type { CardReservation, TripCard } from '../types/trip';

export const GEMINI_API_KEY_STORAGE = 'shiori-gemini-api-key-v1';

export interface SmartExtractResult {
  title: string;
  time: string;
  badge: string;
  desc: string;
  mapQuery: string;
  mapUrl: string;
  official: string;
  tabelog: string;
  jalan: string;
  asoview: string;
  reservation: CardReservation;
}

function safeHttpsUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s || s.length > 2000) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}

function padTime(hour: string | number, minute: string | number): string {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function extractSmartTimeRange(text: string): string {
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

function inferCardBadge(text: string, links: { tabelog: string; jalan: string }): string {
  if (links.tabelog || /ランチ|ディナー|夕食|昼食|朝食|レストラン|居酒屋|寿司|ラーメン|餃子|焼肉|食堂|ビストロ/.test(text)) {
    return 'GOURMET';
  }
  if (/カフェ|喫茶|コーヒー|スタバ|ベーカリー|スイーツ|茶屋/.test(text)) return 'CAFE';
  if (links.jalan || /ホテル|旅館|宿泊|チェックイン|チェックアウト|ペンション|民宿/.test(text)) return 'HOTEL';
  if (/新幹線|JR|電車|地下鉄|駅|特急|ホーム|乗車|切符|メトロ|みなとみらい線/.test(text)) return 'TRAIN';
  if (/レンタカー|高速|IC|SA|PA|駐車場|ドライブ|給油|ガソリン|カーシェア/.test(text)) return 'DRIVE';
  return 'SPOT';
}

export function parseSmartCardInput(rawText: string): SmartExtractResult {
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
    } catch {
      continue;
    }
    if (
      !mapUrl &&
      (host === 'maps.app.goo.gl' ||
        (host === 'goo.gl' && pathName.startsWith('/maps/')) ||
        (host.includes('google.') && pathName.startsWith('/maps')) ||
        host.startsWith('maps.google.'))
    ) {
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
  const badge = inferCardBadge(normalized, { tabelog, jalan });

  const numberMatch = normalized.match(/予約番号[：:\s#]*([A-Za-z0-9-]{4,40})/);
  const phoneMatch = normalized.match(/0\d{1,4}-\d{1,4}-\d{3,4}/);
  const deadlineMatch = normalized.match(/キャンセル[^\n。]{0,30}/);
  const nameMatch = normalized.match(/(?:予約名義|予約者|お名前)[：:\s]*([^\n]{1,40})/);
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const noteLine = lines.find((l) => /集合|受付|入場|当日券|再入場|駐車場/.test(l) && !/^https:\/\//.test(l)) || '';

  const reservation: CardReservation = {};
  if (numberMatch) reservation.number = numberMatch[1].trim();
  if (phoneMatch) reservation.phone = phoneMatch[0].trim();
  if (deadlineMatch) reservation.deadline = deadlineMatch[0].trim().slice(0, 40);
  if (nameMatch) reservation.name = nameMatch[1].trim().slice(0, 120);
  if (noteLine) reservation.note = noteLine.slice(0, 240);

  const addrMatch = normalized.match(/(?:住所|場所|会場|所在地)[：:\s]*([^\n]{2,120})/);
  const nonMetaLines = lines.filter((l) => {
    if (/^https?:\/\//.test(l)) return false;
    if (/^(?:予約番号|予約名義|予約者|お名前|電話|TEL|住所|場所|会場|所在地|キャンセル|日時|時間|URL)[：:]/i.test(l)) {
      return false;
    }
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
  const descCandidates = nonMetaLines
    .slice(1)
    .map((l) => l.replace(/https?:\/\/\S+/g, '').trim())
    .filter(Boolean);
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
    reservation,
  };
}

export function applySmartExtractToCard(card: TripCard, extracted: SmartExtractResult): TripCard {
  const next: TripCard = { ...card };
  if (extracted.title) next.title = extracted.title;
  if (extracted.time) next.time = extracted.time;
  if (extracted.badge) next.badge = extracted.badge;
  if (extracted.desc) next.desc = extracted.desc;
  if (extracted.mapQuery) next.mapQuery = extracted.mapQuery;
  if (extracted.mapUrl) next.mapUrl = extracted.mapUrl;
  if (extracted.official) next.official = extracted.official;
  if (extracted.tabelog) next.tabelog = extracted.tabelog;
  if (extracted.jalan) next.jalan = extracted.jalan;
  if (extracted.asoview) next.asoview = extracted.asoview;
  if (Object.keys(extracted.reservation).length) {
    next.reservation = { ...(card.reservation || {}), ...extracted.reservation };
  }
  return next;
}

export async function extractWithGemini(rawText: string, apiKey: string): Promise<SmartExtractResult> {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const prompt = `次の旅行予約メールやメモからスポット情報をJSONのみで抽出してください。存在しない項目は空文字にしてください。
キー: title, time (HH:MM - HH:MM), badge (SPOT|GOURMET|CAFE|HOTEL|TRAIN|DRIVE), desc (75文字以内), mapQuery, reservationNumber, phone, deadline, reservationName, note
テキスト:\n${rawText.slice(0, 4000)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim(),
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const fallback = parseSmartCardInput(rawText);
  return {
    title: String(parsed.title || fallback.title || '').slice(0, 120),
    time: String(parsed.time || fallback.time || '').slice(0, 17),
    badge: String(parsed.badge || fallback.badge || 'SPOT').slice(0, 20),
    desc: String(parsed.desc || fallback.desc || '').slice(0, 75),
    mapQuery: String(parsed.mapQuery || fallback.mapQuery || '').slice(0, 300),
    mapUrl: fallback.mapUrl,
    official: fallback.official,
    tabelog: fallback.tabelog,
    jalan: fallback.jalan,
    asoview: fallback.asoview,
    reservation: {
      ...fallback.reservation,
      ...(parsed.reservationNumber ? { number: String(parsed.reservationNumber).slice(0, 120) } : {}),
      ...(parsed.phone ? { phone: String(parsed.phone).slice(0, 40) } : {}),
      ...(parsed.deadline ? { deadline: String(parsed.deadline).slice(0, 40) } : {}),
      ...(parsed.reservationName ? { name: String(parsed.reservationName).slice(0, 120) } : {}),
      ...(parsed.note ? { note: String(parsed.note).slice(0, 240) } : {}),
    },
  };
}
