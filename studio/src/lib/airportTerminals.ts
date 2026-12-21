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
  note?: string;
  matchedAirline?: AirlineCode;
}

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
  if (/ジェットスター|jetstar|\bGK\s*\d*/i.test(text) || /(?:\b|^)GK\d+/i.test(text)) return 'JETSTAR';
  if (/ピーチ|peach|\bMM\s*\d+/i.test(text) || /^MM$/i.test((carrier || '').trim())) return 'PEACH';
  if (/エアドゥ|エア・ドゥ|air\s*do|\bHD\s*\d+/i.test(text) || /^HD$/i.test((carrier || '').trim())) return 'AIRDO';
  if (/スカイマーク|skymark|\bBC\s*\d+/i.test(text) || /^BC$/i.test((carrier || '').trim())) return 'SKYMARK';
  if (/スターフライヤー|star\s*flyer|\b7G\s*\d+/i.test(text) || /^7G$/i.test((carrier || '').trim())) return 'STARFLYER';
  if (/ソラシド|solaseed|\b6J\s*\d+/i.test(text) || /^6J$/i.test((carrier || '').trim())) return 'SOLASEED';
  if (/春秋|spring|\bIJ\s*\d+/i.test(text) || /^IJ$/i.test((carrier || '').trim())) return 'SPRING';
  if (/zipair|ジップエア|\bZG\s*\d+/i.test(text) || /^ZG$/i.test((carrier || '').trim())) return 'ZIPAIR';
  if (/日本航空|\bJAL\b|\bJL\s*\d+/i.test(text) || /^JL\d+/i.test((serviceName || '').trim())) return 'JAL';
  if (/全日空|\bANA\b|\bNH\s*\d+/i.test(text) || /^NH\d+/i.test((serviceName || '').trim())) return 'ANA';
  return null;
}

function lookupAirportTerminal(
  placeName: string | undefined,
  airline: AirlineCode | null
): { terminal: string; note?: string } | null {
  const name = String(placeName || '').trim();
  if (!name) return null;

  // 成田国際空港 (NRT)
  if (/成田|\bNRT\b/i.test(name)) {
    if (airline === 'JAL') return { terminal: '第2ターミナル' };
    if (airline === 'ANA' || airline === 'PEACH' || airline === 'ZIPAIR') {
      return { terminal: '第1ターミナル' };
    }
    if (airline === 'JETSTAR' || airline === 'SPRING') {
      return {
        terminal: '第3ターミナル（LCC）',
        note: '第3ターミナルは第2Tから連絡バス約5分・徒歩約15分。余裕を持って移動してください',
      };
    }
    return {
      terminal: '第1〜3ターミナル（航空会社別に確認）',
      note: '成田空港: ANA/Peach=第1T、JAL=第2T、Jetstar/Spring=第3T（第2Tから連絡バス約5分）',
    };
  }

  // 羽田空港 (HND)
  if (/羽田|東京国際空港|\bHND\b/i.test(name)) {
    if (airline === 'JAL' || airline === 'SKYMARK' || airline === 'STARFLYER') {
      return { terminal: '第1ターミナル' };
    }
    if (airline === 'ANA' || airline === 'AIRDO' || airline === 'SOLASEED') {
      return { terminal: '第2ターミナル' };
    }
    return { terminal: '第1・第2ターミナル（JAL系T1 / ANA系T2）' };
  }

  // 関西国際空港 (KIX)
  if (/関西|\bKIX\b/i.test(name)) {
    if (airline === 'PEACH') {
      return {
        terminal: '第2ターミナル（LCC）',
        note: '第2ターミナルへはエアロプラザから無料連絡バス約7〜9分',
      };
    }
    return { terminal: '第1ターミナル' };
  }

  // 中部国際空港 (NGO)
  if (/中部|セントレア|\bNGO\b/i.test(name)) {
    if (airline === 'JETSTAR') {
      return { terminal: '第2ターミナル' };
    }
    return { terminal: '第1ターミナル' };
  }

  // 大阪国際空港・伊丹 (ITM)
  if (/伊丹|大阪国際|\bITM\b/i.test(name)) {
    if (airline === 'JAL') return { terminal: '北ターミナル' };
    if (airline === 'ANA') return { terminal: '南ターミナル' };
    return { terminal: '北（JAL）/ 南（ANA）ターミナル' };
  }

  // 新千歳空港 (CTS)
  if (/新千歳|\bCTS\b/i.test(name)) {
    if (airline === 'JAL' || airline === 'JETSTAR') return { terminal: '国内線ターミナル（北側）' };
    if (airline === 'ANA' || airline === 'AIRDO' || airline === 'PEACH' || airline === 'SKYMARK') {
      return { terminal: '国内線ターミナル（南側）' };
    }
    return { terminal: '国内線ターミナル' };
  }

  // 函館空港 (HKD)
  if (/函館|\bHKD\b/i.test(name)) {
    return { terminal: '国内線旅客ターミナル（1F受付・2F保安検査）' };
  }

  // 福岡空港 (FUK)
  if (/福岡|\bFUK\b/i.test(name)) {
    return { terminal: '国内線旅客ターミナル（地下鉄直結）' };
  }

  // 那覇空港 (OKA)
  if (/那覇|\bOKA\b/i.test(name)) {
    return { terminal: '国内線旅客ターミナル' };
  }

  // その他の主要国内空港
  if (/旭川|女満別|釧路|帯広|鹿児島|宮崎|熊本|長崎|松山|高松|広島|仙台|小松/.test(name)) {
    return { terminal: '旅客ターミナル（国内線）' };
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

  const notes = [dep?.note, arr?.note].filter((n): n is string => Boolean(n));
  const uniqueNotes = Array.from(new Set(notes));

  return {
    ...(dep ? { departureTerminal: dep.terminal } : {}),
    ...(arr ? { arrivalTerminal: arr.terminal } : {}),
    ...(uniqueNotes.length > 0 ? { note: uniqueNotes.join(' / ') } : {}),
    ...(matchedAirline ? { matchedAirline } : {}),
  };
}

export function formatMatchedAirlineLabel(code?: AirlineCode): string {
  return code ? AIRLINE_LABELS[code] : '';
}
