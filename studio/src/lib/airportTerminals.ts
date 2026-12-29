export type AirlineCode =
  | 'JAL'
  | 'ANA'
  | 'JETSTAR'
  | 'PEACH'
  | 'AIRDO'
  | 'SKYMARK'
  | 'STARFLYER'
  | 'SOLASEED'
  | 'SPRING'
  | 'ZIPAIR';

export interface AirportTerminalSuggestion {
  departureTerminal?: string;
  arrivalTerminal?: string;
  departureLabel?: string;
  arrivalLabel?: string;
  carrierLabel?: string;
  note?: string;
  matchedAirline?: AirlineCode;
}

const LCC_AIRLINES = new Set<AirlineCode>(['JETSTAR', 'PEACH', 'SPRING', 'ZIPAIR']);
const FSC_AIRLINES = new Set<AirlineCode>(['JAL', 'ANA', 'AIRDO', 'SKYMARK', 'STARFLYER', 'SOLASEED']);

const AIRLINE_LABELS: Record<AirlineCode, string> = {
  JAL: 'JAL',
  ANA: 'ANA',
  JETSTAR: 'Jetstar',
  PEACH: 'Peach',
  AIRDO: 'AIRDO',
  SKYMARK: 'Skymark',
  STARFLYER: 'StarFlyer',
  SOLASEED: 'Solaseed Air',
  SPRING: 'Spring Japan',
  ZIPAIR: 'ZIPAIR',
};

function detectAirline(carrier?: string, serviceName?: string): AirlineCode | null {
  const text = `${carrier || ''} ${serviceName || ''}`.trim();
  if (!text) return null;
  if (/ジェットスター|jetstar|\bGK\s*\d+/i.test(text) || /^GK$/i.test((carrier || '').trim())) return 'JETSTAR';
  if (/ピーチ|peach|\bMM\s*\d+/i.test(text) || /^MM$/i.test((carrier || '').trim())) return 'PEACH';
  if (/エアドゥ|エア・ドゥ|air\s*do|\bHD\s*\d+/i.test(text) || /^HD$/i.test((carrier || '').trim())) return 'AIRDO';
  if (/スカイマーク|skymark|\bBC\s*\d+/i.test(text) || /^BC$/i.test((carrier || '').trim())) return 'SKYMARK';
  if (/スターフライヤー|star\s*flyer|\b7G\s*\d+/i.test(text) || /^7G$/i.test((carrier || '').trim())) return 'STARFLYER';
  if (/ソラシド|solaseed|\b6J\s*\d+/i.test(text) || /^6J$/i.test((carrier || '').trim())) return 'SOLASEED';
  if (/春秋|spring|\bIJ\s*\d+/i.test(text) || /^IJ$/i.test((carrier || '').trim())) return 'SPRING';
  if (/zipair|ジップエア|\bZG\s*\d+/i.test(text) || /^ZG$/i.test((carrier || '').trim())) return 'ZIPAIR';
  if (/日本航空|\bJAL(?:\b|\s*\d+)|\bJL\s*\d+/i.test(text) || /^JL\d+/i.test((serviceName || '').trim())) return 'JAL';
  if (/全日空|\bANA(?:\b|\s*\d+)|\bNH\s*\d+/i.test(text) || /^NH\d+/i.test((serviceName || '').trim())) return 'ANA';
  return null;
}

function lookupAirportTerminal(
  placeName: string | undefined,
  airline: AirlineCode | null
): { terminal: string; label?: string; note?: string } | null {
  const name = String(placeName || '').trim();
  if (!name) return null;

  // 成田国際空港 (NRT)
  if (/成田|\bNRT\b/i.test(name)) {
    const label = /\bNRT\b/i.test(name) ? name : `${name} (NRT)`;
    if (airline === 'JAL') return { terminal: '第2ターミナル', label };
    if (airline === 'ANA' || airline === 'PEACH' || airline === 'ZIPAIR') {
      return { terminal: '第1ターミナル', label };
    }
    if (airline === 'JETSTAR' || airline === 'SPRING') {
      return {
        terminal: '第3ターミナル（LCC）',
        label,
        note: '第3ターミナルは第2Tから連絡バス約5分・徒歩約15分。余裕を持って移動してください',
      };
    }
    return {
      terminal: '第1〜3ターミナル（航空会社別に確認）',
      label,
      note: '成田空港: ANA/Peach=第1T、JAL=第2T、Jetstar/Spring=第3T（第2Tから連絡バス約5分）',
    };
  }

  // 羽田空港 (HND)
  if (/羽田|東京国際空港|\bHND\b/i.test(name)) {
    const label = /\bHND\b/i.test(name) ? name : `${name} (HND)`;
    if (airline === 'JAL' || airline === 'SKYMARK' || airline === 'STARFLYER') {
      return { terminal: '第1ターミナル', label };
    }
    if (airline === 'ANA' || airline === 'AIRDO' || airline === 'SOLASEED') {
      return { terminal: '第2ターミナル', label };
    }
    return { terminal: '第1・第2ターミナル（JAL系T1 / ANA系T2）', label };
  }

  // 関西国際空港 (KIX)
  if (/関西|\bKIX\b/i.test(name)) {
    const label = /\bKIX\b/i.test(name) ? name : `${name} (KIX)`;
    if (airline === 'PEACH') {
      return {
        terminal: '第2ターミナル（LCC）',
        label,
        note: '第2ターミナルへはエアロプラザから無料連絡バス約7〜9分',
      };
    }
    return { terminal: '第1ターミナル', label };
  }

  // 中部国際空港 (NGO)
  if (/中部|セントレア|\bNGO\b/i.test(name)) {
    const label = /\bNGO\b/i.test(name) ? name : `${name} (NGO)`;
    if (airline === 'JETSTAR') {
      return { terminal: '第2ターミナル', label };
    }
    return { terminal: '第1ターミナル', label };
  }

  // 大阪国際空港・伊丹 (ITM)
  if (/伊丹|大阪国際|\bITM\b/i.test(name)) {
    const label = /\bITM\b/i.test(name) ? name : `${name} (ITM)`;
    if (airline === 'JAL') return { terminal: '北ターミナル', label };
    if (airline === 'ANA') return { terminal: '南ターミナル', label };
    return { terminal: '北（JAL）/ 南（ANA）ターミナル', label };
  }

  // 新千歳空港 (CTS)
  if (/新千歳|\bCTS\b/i.test(name)) {
    const label = /\bCTS\b/i.test(name) ? name : `${name} (CTS)`;
    if (airline === 'JAL' || airline === 'JETSTAR') return { terminal: '国内線ターミナル（北側）', label };
    if (airline === 'ANA' || airline === 'AIRDO' || airline === 'PEACH' || airline === 'SKYMARK') {
      return { terminal: '国内線ターミナル（南側）', label };
    }
    return { terminal: '国内線ターミナル', label };
  }

  // 函館空港 (HKD)
  if (/函館|\bHKD\b/i.test(name)) {
    const label = /\bHKD\b/i.test(name) ? name : `${name} (HKD)`;
    return { terminal: '国内線旅客ターミナル（1F受付・2F保安検査）', label };
  }

  // 福岡空港 (FUK)
  if (/福岡|\bFUK\b/i.test(name)) {
    const label = /\bFUK\b/i.test(name) ? name : `${name} (FUK)`;
    return { terminal: '国内線旅客ターミナル（地下鉄直結）', label };
  }

  // 那覇空港 (OKA)
  if (/那覇|\bOKA\b/i.test(name)) {
    const label = /\bOKA\b/i.test(name) ? name : `${name} (OKA)`;
    return { terminal: '国内線旅客ターミナル', label };
  }

  // その他の主要国内空港
  if (/旭川|女満別|釧路|帯広|鹿児島|宮崎|熊本|長崎|松山|高松|広島|仙台|小松/.test(name)) {
    return { terminal: '旅客ターミナル（国内線）', label: name };
  }

  return null;
}

export function suggestAirportTerminals(params: {
  departure?: string;
  arrival?: string;
  carrier?: string;
  serviceName?: string;
}): AirportTerminalSuggestion | null {
  const matchedAirline = detectAirline(params.carrier, params.serviceName);
  const dep = lookupAirportTerminal(params.departure, matchedAirline);
  const arr = lookupAirportTerminal(params.arrival, matchedAirline);
  if (!dep && !arr) return null;

  const airlineNote = matchedAirline
    ? LCC_AIRLINES.has(matchedAirline)
      ? 'LCCは出発30分前までにチェックイン・手荷物締切（搭乗口は20〜25分前）'
      : FSC_AIRLINES.has(matchedAirline)
        ? '国内線は出発20分前までに保安検査場通過（手荷物預けは20〜30分前目安）'
        : ''
    : '';

  const notes = [dep?.note, arr?.note, airlineNote].filter((n): n is string => Boolean(n));
  const uniqueNotes = Array.from(new Set(notes));
  const carrierLabel = matchedAirline ? AIRLINE_LABELS[matchedAirline] : undefined;

  return {
    ...(dep ? { departureTerminal: dep.terminal, departureLabel: dep.label } : {}),
    ...(arr ? { arrivalTerminal: arr.terminal, arrivalLabel: arr.label } : {}),
    ...(carrierLabel ? { carrierLabel } : {}),
    ...(uniqueNotes.length > 0 ? { note: uniqueNotes.join(' / ').slice(0, 200) } : {}),
    ...(matchedAirline ? { matchedAirline } : {}),
  };
}

export function buildFlightLookupUrl(serviceName?: string, carrier?: string): string {
  const q = [carrier, serviceName].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
  if (!q) return '';
  return `https://www.google.com/search?q=${encodeURIComponent(`${q} 運航状況 時刻`)}`;
}

export interface CarrierAppLink {
  id: string;
  label: string;
  webUrl: string;
  androidIntent?: string;
  iosUrl?: string;
}

const CARRIER_APP_RULES: Array<{ re: RegExp; link: CarrierAppLink }> = [
  {
    re: /全日空|\bANA(?:\b|\s*\d+)|\bNH\s*\d+/i,
    link: {
      id: 'ana',
      label: 'ANAアプリ',
      webUrl: 'https://www.ana.co.jp/',
      androidIntent:
        'intent://#Intent;scheme=https;package=jp.co.ana.android.travel;S.browser_fallback_url=https%3A%2F%2Fwww.ana.co.jp%2F;end',
      iosUrl: 'anaapp://',
    },
  },
  {
    re: /日本航空|\bJAL(?:\b|\s*\d+)|\bJL\s*\d+/i,
    link: { id: 'jal', label: 'JALを開く', webUrl: 'https://www.jal.co.jp/jp/ja/' },
  },
  {
    re: /ジェットスター|jetstar|\bGK\s*\d+/i,
    link: {
      id: 'jetstar',
      label: 'Jetstar 予約管理',
      webUrl: 'https://www.jetstar.com/jp/ja/manage-bookings',
    },
  },
  {
    re: /ピーチ|peach|\bMM\s*\d+/i,
    link: { id: 'peach', label: 'Peach 予約確認', webUrl: 'https://www.flypeach.com/um/trips' },
  },
  {
    re: /エアドゥ|エア・ドゥ|air\s*do|\bHD\s*\d+/i,
    link: { id: 'airdo', label: 'AIRDO', webUrl: 'https://www.airdo.jp/' },
  },
  {
    re: /スカイマーク|skymark|\bBC\s*\d+/i,
    link: { id: 'skymark', label: 'スカイマーク', webUrl: 'https://www.skymark.co.jp/ja/' },
  },
  {
    re: /スターフライヤー|star\s*flyer|\b7G\s*\d+/i,
    link: { id: 'starflyer', label: 'スターフライヤー', webUrl: 'https://www.starflyer.jp/' },
  },
  {
    re: /ソラシド|solaseed|\b6J\s*\d+/i,
    link: { id: 'solaseed', label: 'ソラシドエア', webUrl: 'https://www.solaseedair.jp/' },
  },
  {
    re: /春秋|spring|\bIJ\s*\d+/i,
    link: { id: 'spring', label: 'Spring Japan', webUrl: 'https://jp.ch.com/' },
  },
  {
    re: /zipair|ジップエア|\bZG\s*\d+/i,
    link: { id: 'zipair', label: 'ZIPAIR', webUrl: 'https://www.zipair.net/ja' },
  },
  {
    re: /スマートEX|JR東海|のぞみ|ひかり|こだま/i,
    link: { id: 'smartex', label: 'スマートEX', webUrl: 'https://smart-ex.jp/' },
  },
  {
    re: /えきねっと|JR東日本|JR北海道|はやぶさ|こまち|北斗/i,
    link: { id: 'ekinet', label: 'えきねっと', webUrl: 'https://www.eki-net.com/' },
  },
  {
    re: /東海汽船|さるびあ丸/i,
    link: { id: 'tokaikisen', label: '東海汽船', webUrl: 'https://www.tokaikisen.co.jp/' },
  },
];

export function resolveCarrierAppLink(transit?: {
  mode?: string;
  carrier?: string;
  serviceName?: string;
}): CarrierAppLink | null {
  if (!transit) return null;
  const hay = `${transit.carrier || ''} ${transit.serviceName || ''}`.trim();
  if (!hay) return null;
  for (const rule of CARRIER_APP_RULES) {
    if (rule.re.test(hay)) return rule.link;
  }
  return null;
}

export function formatMatchedAirlineLabel(code?: AirlineCode): string {
  return code ? AIRLINE_LABELS[code] : '';
}
