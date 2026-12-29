import type { CardReservation, CardTransit, TransitMode, TripCard } from '../types/trip';
import { suggestAirportTerminals } from './airportTerminals';
import { isGoogleMapsUrl } from './tripSchema';
import {
  GEMINI_ACTIVE_MODELS,
  extractGeminiTextFromParts,
  resolveGeminiProviders,
} from './googleRoutes';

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
  if (!s || s.length > 2000 || /[\x00-\x20\x7f\\]/.test(s)) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') ? u.href : '';
  } catch {
    return '';
  }
}

function extractJsonObjectText(raw: string): string {
  const trimmed = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  return firstObj >= 0 && lastObj > firstObj ? trimmed.slice(firstObj, lastObj + 1) : trimmed;
}

function padTime(hour: string | number, minute: string | number): string {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function extractSmartTimeRange(text: string): string {
  const rangeColon = text.match(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)\s*[-–—〜~]\s*([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
  if (rangeColon) {
    const start = padTime(rangeColon[1], rangeColon[2]);
    const end = padTime(rangeColon[3], rangeColon[4]);
    if (start && end) return `${start} - ${end}`;
  }
  const rangeJp = text.match(/(?<!\d)([01]?\d|2[0-3])時(?:([0-5]\d)分)?\s*[-–—〜~]\s*([01]?\d|2[0-3])時(?:([0-5]\d)分)?/);
  if (rangeJp) {
    const start = padTime(rangeJp[1], rangeJp[2] || 0);
    const end = padTime(rangeJp[3], rangeJp[4] || 0);
    if (start && end) return `${start} - ${end}`;
  }
  const single = text.match(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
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
    try {
      const u = new URL(cleaned);
      host = u.hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!mapUrl && isGoogleMapsUrl(cleaned)) {
      mapUrl = cleaned;
    } else if (!tabelog && (host === 'tabelog.com' || host.endsWith('.tabelog.com'))) {
      tabelog = cleaned;
    } else if (!jalan && (host === 'jalan.net' || host.endsWith('.jalan.net'))) {
      jalan = cleaned;
    } else if (!asoview && (host === 'asoview.com' || host.endsWith('.asoview.com'))) {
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
  const key = apiKey.trim();
  if (!key) throw new Error('Gemini APIキーが設定されていません。');
  const providers = resolveGeminiProviders();
  const prompt = `次の旅行予約メールやメモからスポット情報をJSONのみで抽出してください。存在しない項目は空文字にしてください。
キー: title, time (HH:MM - HH:MM), badge (SPOT|GOURMET|CAFE|HOTEL|TRAIN|DRIVE), desc (75文字以内), mapQuery, reservationNumber, phone, deadline, reservationName, note
テキスト:\n${rawText.slice(0, 4000)}`;
  let lastRes: Response | null = null;
  let stopAll = false;
  for (const provider of providers) {
    if (stopAll) break;
    let saw429OnProvider = false;
    for (const model of GEMINI_ACTIVE_MODELS) {
      const endpoint = `${provider.baseUrl}/${model}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (res.ok) {
        lastRes = res;
        stopAll = true;
        break;
      }
      if (res.status === 429) {
        lastRes = res;
        saw429OnProvider = true;
        continue;
      }
      if (!saw429OnProvider) {
        lastRes = res;
      }
      if (res.status === 404 || res.status >= 500) {
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        break;
      }
      stopAll = true;
      break;
    }
    if (saw429OnProvider) {
      break;
    }
  }
  if (!lastRes || !lastRes.ok) throw new Error(`Gemini API HTTP ${lastRes?.status ?? 'error'}`);
  const data = await lastRes.json();
  const rawOutput = extractGeminiTextFromParts(data?.candidates?.[0]?.content?.parts) || '{}';
  const cleaned = extractJsonObjectText(rawOutput) || '{}';
  const rawParsed = JSON.parse(cleaned);
  const parsed =
    rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)
      ? (rawParsed as Record<string, unknown>)
      : {};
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

export function parseTransitPasteText(rawText: string): Partial<CardTransit> {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return {};

  let mode: TransitMode = 'TRAIN';
  const airlineCodeSrc = 'JL|NH|GK|MM|HD|BC|7G|6J|IJ|ZG|JAL|ANA';
  const trainNameSrc =
    'のぞみ|ひかり|こだま|はやぶさ|こまち|かがやき|はくたか|あさま|とき|やまびこ|つばさ|なすの|さくら|みずほ|つばめ|かもめ|北斗|おおぞら|とかち|ライラック|カムイ|すずらん|あずさ|かいじ|成田エクスプレス|NEX|はるか|サンダーバード|しらさぎ|ソニック|にちりん|しなの|ひだ';
  const flightCodeMatch = text.match(new RegExp(`\\b(${airlineCodeSrc})\\s*(\\d{1,4})\\b`, 'i'));
  const shinkansenMatch = text.match(new RegExp(`((?:${trainNameSrc})\\s*\\d{1,3}\\s*号)`));
  const hasStrongFlightKeyword = Boolean(
    flightCodeMatch || /フライト|便名|航空|搭乗|保安検査|ゲート/.test(text)
  );
  const hasWeakAirportKeyword = /空港|ターミナル/.test(text);
  const hasFerryKeyword = /フェリー|客船|クルーズ|桟橋|乗船|出航|さるびあ丸|さんふらわあ/.test(text);
  const hasBusKeyword = /高速バス|路線バス|リムジンバス|シャトルバス|バスタ|バス停|のりば/.test(text);

  if (flightCodeMatch) mode = 'AIRPLANE';
  else if (hasStrongFlightKeyword && !shinkansenMatch && !/乗船|出航|さるびあ丸|さんふらわあ/.test(text)) mode = 'AIRPLANE';
  else if (hasFerryKeyword) mode = 'FERRY';
  else if (shinkansenMatch) mode = 'TRAIN';
  else if (hasBusKeyword) mode = 'BUS';
  else if (hasWeakAirportKeyword) mode = 'AIRPLANE';
  else mode = 'TRAIN';

  let serviceName = '';
  if (mode === 'AIRPLANE') {
    if (flightCodeMatch) {
      serviceName = `${flightCodeMatch[1].toUpperCase()}${flightCodeMatch[2]}`;
    } else {
      const m = text.match(/便名[：:\s]*([^\n]{1,40})/);
      if (m) serviceName = m[1].trim();
    }
  } else if (shinkansenMatch) {
    serviceName = shinkansenMatch[1].replace(/\s+/g, ' ').trim();
  } else {
    const lineMatch = text.match(/([^\n\s]{2,20}(?:線|ライナー|バス|シャトル|エクスプレス|丸))/);
    if (lineMatch) serviceName = lineMatch[1].trim();
  }

  let carrier = '';
  const carrierChecks: Array<[RegExp, string]> = [
    [/ジェットスター|Jetstar|\bGK\s*\d+/i, 'Jetstar'],
    [/ピーチ|Peach|\bMM\s*\d+/i, 'Peach'],
    [/エアドゥ|エア・ドゥ|AIR\s*DO|\bHD\s*\d+/i, 'AIRDO'],
    [/スカイマーク|Skymark|\bBC\s*\d+/i, 'Skymark'],
    [/スターフライヤー|Star\s*Flyer|\b7G\s*\d+/i, 'StarFlyer'],
    [/ソラシド|Solaseed|\b6J\s*\d+/i, 'Solaseed Air'],
    [/春秋|Spring|\bIJ\s*\d+/i, 'Spring Japan'],
    [/ZIPAIR|\bZG\s*\d+/i, 'ZIPAIR'],
    [/日本航空|\bJAL(?:\b|\s*\d+)|\bJL\s*\d+/i, 'JAL'],
    [/全日空|\bANA(?:\b|\s*\d+)|\bNH\s*\d+/i, 'ANA'],
    [/JR北海道/, 'JR北海道'],
    [/JR東日本/, 'JR東日本'],
    [/JR東海/, 'JR東海'],
    [/JR西日本/, 'JR西日本'],
    [/JR九州/, 'JR九州'],
    [/東海汽船/, '東海汽船'],
  ];
  for (const [re, label] of carrierChecks) {
    if (re.test(text)) {
      carrier = label;
      break;
    }
  }

  // Extract departure & arrival places: prefer explicit non-time labels before arrow/prose heuristics
  const datePrefixSrc =
    '(?:\\d{4}[/-]\\d{1,2}[/-]\\d{1,2}|\\d{4}年\\d{1,2}月\\d{1,2}日|\\d{1,2}[/-]\\d{1,2}|\\d{1,2}月\\d{1,2}日)(?:\\s*[（(](?:[日月火水木金土日]|Mon|Tue|Wed|Thu|Fri|Sat|Sun)[）)])?';
  const clockSrc = '(?:[01]?\\d|2[0-3])[:：時][0-5]\\d(?:\\s*分)?';
  const secondaryLabelRe = /\s+(?:出発地?|到着地?|出発空港|到着空港|乗車駅|降車駅|乗車地|降車地|発|着)[：:].*$/;
  const dateOnlyRe = new RegExp(`^${datePrefixSrc}$`, 'i');
  const labelOnlyRe = /^(?:出発地?|到着地?|出発空港|到着空港|乗車駅|降車駅|乗車地|降車地|発|着)[：:\s]*$/;
  const timeOrDateOnlyRe = new RegExp(
    `^(?:${datePrefixSrc}\\s*)?(?:${clockSrc}(?:\\s*(?:〜|~|-|–|—|→|➔|から)\\s*${clockSrc})?)?(?:\\s*(?:発|着|出発|到着))*$`,
    'i'
  );
  const isTimeOrDateOnly = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed || dateOnlyRe.test(trimmed) || labelOnlyRe.test(trimmed)) return true;
    if (!/[\p{L}\p{N}]/u.test(trimmed)) return true;
    const bare = trimmed
      .replace(/[（(]\s*(?:発|着)\s*[）)]/g, '')
      .replace(/[（(]?\s*(?:予定|JST|確定|仮|頃)\s*[）)]?/gi, '')
      .replace(/^[〜~\-–—→➔:：\s]+|[〜~\-–—→➔:：\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!bare || dateOnlyRe.test(bare) || labelOnlyRe.test(bare) || !/[\p{L}\p{N}]/u.test(bare)) return true;
    return timeOrDateOnlyRe.test(bare);
  };
  const stripEdgeClock = (val: string) =>
    val
      .replace(new RegExp(`^${datePrefixSrc}\\s*${clockSrc}\\s*(?:JST\\s*)?(?:発|着)?\\s*`, 'i'), '')
      .replace(new RegExp(`^${clockSrc}\\s*(?:JST\\s*)?(?:発|着)?\\s*`, 'i'), '')
      .replace(new RegExp(`\\s*[（(]\\s*(?:${datePrefixSrc}\\s*)?${clockSrc}(?:\\s*(?:JST|発|着|予定|確定|頃))*\\s*[）)]\\s*(?:発|着)?\\s*$`, 'i'), '')
      .replace(new RegExp(`\\s+${datePrefixSrc}\\s*$`, 'i'), '')
      .replace(new RegExp(`\\s+(?:発|着)?\\s*${clockSrc}.*$`, 'i'), '')
      .replace(new RegExp(`\\s*(?:発|着)?\\s*${clockSrc}(?:\\s*(?:JST|発|着|予定|頃|[（(](?:予定|発|着|確定|JST)[）)]))*\\s*$`, 'i'), '')
      .replace(new RegExp(`\\s+${datePrefixSrc}\\s*$`, 'i'), '')
      .replace(/[（(]\s*$/, '')
      .replace(/^\s*[）)]/, '')
      .trim();
  const cleanPlaceCandidate = (raw: string) => {
    const bounded = raw.replace(secondaryLabelRe, '').trim();
    if (!bounded || isTimeOrDateOnly(bounded)) return '';
    const cleaned = stripEdgeClock(bounded);
    return cleaned && !isTimeOrDateOnly(cleaned) ? cleaned : '';
  };
  const servicePrefixRe = new RegExp(`^(?:(?:${airlineCodeSrc}|[A-Z]{2,3})\\s*\\d{1,4}|(?:${trainNameSrc})\\s*\\d{1,3}\\s*号)\\s+`, 'i');
  const cleanArrowSide = (raw: string, isDeparture: boolean) => {
    let s = raw.replace(isDeparture ? /^(?:出発地?|発|区間)[：:\s]+/ : /^(?:到着地?|着)[：:\s]+/, '').trim();
    if (isDeparture) {
      s = s.replace(servicePrefixRe, '').trim();
    }
    return cleanPlaceCandidate(s);
  };
  const matchPlaceLabel = (patterns: RegExp[]) => {
    for (const pattern of patterns) {
      for (const m of text.matchAll(pattern)) {
        const cleaned = cleanPlaceCandidate(m[1]);
        if (cleaned) return cleaned;
      }
    }
    return '';
  };

  let departure = matchPlaceLabel([
    /(?:^|\n)\s*(?:出発地?|出発空港|乗車駅|乗車地|発)[：:\s]+([^\n]{2,30})/g,
    /(?:出発地?|出発空港|乗車駅|乗車地)[：:\s]+([^\n]{2,30})/g,
  ]);
  let arrival = matchPlaceLabel([
    /(?:^|\n)\s*(?:到着地?|到着空港|降車駅|降車地|着)[：:\s]+([^\n]{2,30})/g,
    /(?:到着地?|到着空港|降車駅|降車地)[：:\s]+([^\n]{2,30})/g,
  ]);

  if (!departure || !arrival) {
    const stripTimeRanges = (line: string) =>
      line
        .replace(new RegExp(`(?<!\\d)${clockSrc}(?!\\d)\\s*(?:発)?\\s*(?:→|➔|⇒|-->|ー>|〜|~|-|–|—|から)\\s*${clockSrc}(?!\\d)`, 'g'), ' ')
        .replace(new RegExp(`[（(]\\s*(?:${datePrefixSrc}\\s*)?${clockSrc}(?:\\s*(?:JST|発|着|予定|確定|頃))*\\s*[）)]\\s*(?:発|着)?`, 'gi'), '');
    const arrowSegSrc = '(?:[^\\n→➔⇒>、,（()）]|[（(][^\\n→➔⇒>、,（()）]{1,24}[）)]){2,60}';
    const arrowRe = new RegExp(`(${arrowSegSrc})\\s*(?:→|➔|⇒|-->|ー>)\\s*(${arrowSegSrc})`);
    const karaRe = /^([^※\n、,。]{2,20})\s*から\s*([^※\n、,。]{2,20})$/;
    let matchedDep = '';
    let matchedArr = '';
    for (const rawLine of text.split('\n')) {
      const cleanedLine = stripTimeRanges(rawLine).trim();
      if (!cleanedLine) continue;
      const m = cleanedLine.match(arrowRe);
      if (m) {
        const candDep = cleanArrowSide(m[1], true);
        const candArr = cleanArrowSide(m[2], false);
        if (candDep && candArr) {
          matchedDep = candDep;
          matchedArr = candArr;
          break;
        }
        continue;
      }
      if (!/^[※*・]|分前|時間前|まで|お進み/.test(cleanedLine)) {
        const km = cleanedLine.match(karaRe);
        if (km) {
          const candDep = cleanArrowSide(km[1], true);
          const candArr = cleanArrowSide(km[2], false);
          if (candDep && candArr) {
            matchedDep = candDep;
            matchedArr = candArr;
            break;
          }
        }
      }
    }
    if (!departure && matchedDep) departure = matchedDep;
    if (!arrival && matchedArr) arrival = matchedArr;
  }

  // Extract departure & arrival times
  let departureTime = '';
  let arrivalTime = '';
  const timeRange = text.match(/(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)\s*(?:発)?\s*(?:→|➔|⇒|-|–|—|〜|~|–)\s*([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/);
  if (timeRange) {
    departureTime = padTime(timeRange[1], timeRange[2]);
    arrivalTime = padTime(timeRange[3], timeRange[4]);
  } else {
    const allTimes = Array.from(text.matchAll(/(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g)).map((m) =>
      padTime(m[1], m[2])
    );
    if (allTimes[0]) departureTime = allTimes[0];
    if (allTimes[1]) arrivalTime = allTimes[1];
  }

  // Gate / Terminal / Platform
  let gate = '';
  const termMatch = text.match(/(?:出発ターミナル|ターミナル)[：:\s]*(第?\d+(?:ターミナル|T)|北ターミナル|南ターミナル|国内線ターミナル)/);
  const platMatch = text.match(/(\d+番線(?:ホーム)?|\d+番のりば|\d+番ゲート)/);
  if (termMatch && platMatch) gate = `${termMatch[1]} ${platMatch[1]}`;
  else if (termMatch) gate = termMatch[1];
  else if (platMatch) gate = platMatch[1];

  // Seat (ignore Japanese floor labels such as 1F到着ロビー / 2F保安検査)
  let seat = '';
  const labeledSeat = text.match(/(?:座席|シート)[：:\s]*([^\n]{1,24})/);
  if (labeledSeat) {
    seat = labeledSeat[1].trim();
  } else {
    const carSeatMatch = text.match(/(\d+号車\s*\d{1,2}[A-Fa-f席番]?)/);
    if (carSeatMatch) {
      seat = carSeatMatch[1].trim();
    } else {
      const bareSeatMatch = text.match(/\b(\d{1,2}[A-F])(?!\s*(?:到着|出発|受付|保安|ロビー|階|フロア|出口|入口|改札|のりば|ホーム))(\b(?:（窓側）|（通路側）)?)/);
      if (bareSeatMatch) seat = `${bareSeatMatch[1]}${bareSeatMatch[2] || ''}`.trim();
    }
  }

  // Booking Ref & URL
  let bookingRef = '';
  const refMatch = text.match(/(?:予約番号|確認番号|照会番号|予約コード|PNR)[：:\s#]*([A-Za-z0-9-]{4,30})/i);
  if (refMatch) bookingRef = refMatch[1].trim();
  const urlMatch = text.match(/https:\/\/[^\s<>"'）」』】]+/);
  const bookingUrl = urlMatch ? safeHttpsUrl(urlMatch[0].replace(/[.,;]+$/, '')) : '';

  const out: Partial<CardTransit> = {
    mode,
    ...(serviceName ? { serviceName: serviceName.slice(0, 100) } : {}),
    ...(carrier ? { carrier: carrier.slice(0, 60) } : {}),
    ...(departure ? { departure: departure.slice(0, 80) } : {}),
    ...(arrival ? { arrival: arrival.slice(0, 80) } : {}),
    ...(departureTime ? { departureTime } : {}),
    ...(arrivalTime ? { arrivalTime } : {}),
    ...(gate ? { gate: gate.slice(0, 80) } : {}),
    ...(seat ? { seat: seat.slice(0, 80) } : {}),
    ...(bookingRef ? { bookingRef: bookingRef.slice(0, 80) } : {}),
    ...(bookingUrl ? { bookingUrl } : {}),
    ...(bookingRef || bookingUrl ? { bookingStatus: 'booked' } : {}),
  };

  if (mode === 'AIRPLANE') {
    const hint = suggestAirportTerminals({
      departure: out.departure,
      arrival: out.arrival,
      carrier: out.carrier,
      serviceName: out.serviceName,
    });
    if (hint) {
      if (!out.carrier && hint.carrierLabel) out.carrier = hint.carrierLabel;
      if (!out.gate && hint.departureTerminal) out.gate = hint.departureTerminal;
      if (!out.arrivalGate && hint.arrivalTerminal) out.arrivalGate = hint.arrivalTerminal;
      if (hint.note) out.note = hint.note;
    }
  }

  return out;
}
