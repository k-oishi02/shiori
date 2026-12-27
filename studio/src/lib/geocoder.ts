import type { GeoPoint, PlaceSearchResult, TripCard } from '../types/trip';
import { isGoogleMapsLoaded } from './googleMaps';
import { geocodeWithGoogle, reverseGeocodeWithGoogle } from './googlePlaces';

const GEO_CACHE_KEY = 'shiori_studio_geo_v4';

export function buildCanonicalGoogleMapsUrl(lat: number, lng: number, placeId?: string): string {
  const base = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
  return placeId && !placeId.startsWith('txt-') && !placeId.startsWith('ctxt-')
    ? `${base}&query_place_id=${encodeURIComponent(placeId)}`
    : base;
}

export function normalizeGeocodeQuery(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const stripped = trimmed
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length >= 2 ? stripped : trimmed;
}

// Built-in landmarks so sample itineraries render accurate map pins even offline.
// Keep ALL patterns strictly unambiguous (require region/city qualifiers so Hakodate/Nagasaki/Kobe spots never match Yokohama).
const SEED_LANDMARKS: Array<{ match: RegExp; lat: number; lng: number; name: string }> = [
  { match: /大船ルミネウィング|Penno\s*Penna/i, lat: 35.3529, lng: 139.5315, name: '大船ルミネウィング' },
  { match: /大船駅/, lat: 35.3541, lng: 139.5313, name: '大船駅' },
  { match: /横浜スカイビル|ポケモンセンターヨコハマ|マルイシティ横浜/, lat: 35.4645, lng: 139.6247, name: '横浜スカイビル' },
  { match: /そごう横浜/, lat: 35.4656, lng: 139.6249, name: 'そごう横浜' },
  { match: /パシフィコ横浜|文具女子博/, lat: 35.46, lng: 139.6353, name: 'パシフィコ横浜 展示ホール' },
  { match: /横浜港大さん橋|横浜大さん橋/, lat: 35.4519, lng: 139.6479, name: '横浜港大さん橋国際客船ターミナル' },
  { match: /ピア赤レンガ|横浜クルーズ/, lat: 35.4534, lng: 139.6451, name: 'ピア赤レンガ桟橋' },
  { match: /横浜赤レンガ/, lat: 35.4524, lng: 139.6429, name: '横浜赤レンガ倉庫' },
  { match: /アトレ竹芝|ウォーターズ竹芝/, lat: 35.656, lng: 139.763, name: 'アトレ竹芝' },
  { match: /竹芝客船ターミナル|竹芝桟橋/, lat: 35.6541, lng: 139.7627, name: '竹芝客船ターミナル' },
  { match: /横浜駅/, lat: 35.4658, lng: 139.6223, name: '横浜駅' },
  { match: /みなとみらい/, lat: 35.4574, lng: 139.6326, name: 'みなとみらい' },
  { match: /横浜中華街/, lat: 35.4426, lng: 139.6451, name: '横浜中華街' },
  { match: /東京駅/, lat: 35.6812, lng: 139.7671, name: '東京駅' },
  { match: /渋谷駅/, lat: 35.658, lng: 139.7016, name: '渋谷駅' },
  { match: /新宿駅/, lat: 35.6896, lng: 139.7006, name: '新宿駅' },
  { match: /品川駅/, lat: 35.6285, lng: 139.7388, name: '品川駅' },
  { match: /松戸駅/, lat: 35.7846, lng: 139.9007, name: '松戸駅' },
  { match: /宇都宮駅/, lat: 36.559, lng: 139.8984, name: '宇都宮駅' },
  { match: /高松駅/, lat: 34.3507, lng: 134.0466, name: '高松' },
  { match: /道後温泉|松山駅/, lat: 33.8521, lng: 132.7864, name: '道後温泉' },
  { match: /鳴門海峡/, lat: 34.238, lng: 134.635, name: '鳴門海峡' },
  { match: /高知駅/, lat: 33.5597, lng: 133.5311, name: '高知' },
  { match: /新島港/, lat: 34.379, lng: 139.261, name: '新島' },
  { match: /式根島港/, lat: 34.3247, lng: 139.2104, name: '式根島' },
  { match: /鎌倉駅/, lat: 35.319, lng: 139.5504, name: '鎌倉' },
  { match: /江の島|江ノ島/, lat: 35.2998, lng: 139.4803, name: '江の島' },
  { match: /京都駅/, lat: 34.9858, lng: 135.7588, name: '京都駅' },
  { match: /大阪駅|梅田駅/, lat: 34.7025, lng: 135.496, name: '大阪駅' },
  { match: /箱根湯本/, lat: 35.2324, lng: 139.1069, name: '箱根' },
  { match: /熱海駅/, lat: 35.1037, lng: 139.0777, name: '熱海駅' },
  { match: /日光東照宮|東武日光駅|JR日光駅/, lat: 36.758, lng: 139.5988, name: '日光' },
  { match: /フェスティカサーキット栃木/, lat: 36.4184, lng: 139.8404, name: 'フェスティカサーキット栃木' },
  { match: /羽田空港/, lat: 35.5494, lng: 139.7798, name: '羽田空港' },
  { match: /成田空港/, lat: 35.772, lng: 140.3929, name: '成田空港' },
];

function readCache(): Record<string, GeoPoint> {
  try {
    const raw = localStorage.getItem(GEO_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, GeoPoint>) : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, GeoPoint>): void {
  try {
    const merged = { ...readCache(), ...cache };
    const entries = Object.entries(merged).slice(-250);
    localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors
  }
}

export function extractCoordsFromMapUrl(mapUrl?: string): GeoPoint | null {
  if (!mapUrl) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(mapUrl);
    } catch {
      return mapUrl;
    }
  })();

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g,
    /[?&](?:q|query|ll|center)=[\s+]*(-?\d+(?:\.\d+)?),[\s+]*(-?\d+(?:\.\d+)?)/g,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g,
  ];
  for (const re of patterns) {
    const matches = Array.from(decoded.matchAll(re));
    const m = matches[matches.length - 1];
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng, source: 'url' };
    }
  }
  return null;
}

export function matchSeedLandmark(query: string): GeoPoint | null {
  const clean = String(query || '').trim();
  if (!clean) return null;
  for (const item of SEED_LANDMARKS) {
    if (item.match.test(clean)) {
      return { lat: item.lat, lng: item.lng, displayName: item.name, source: 'seed' };
    }
  }
  return null;
}

export function parseGsiResponse(json: unknown): PlaceSearchResult[] {
  if (!Array.isArray(json)) return [];
  const results: PlaceSearchResult[] = [];
  for (let i = 0; i < Math.min(json.length, 8); i++) {
    const item = json[i] as {
      geometry?: { coordinates?: [number, number] };
      properties?: { title?: string; addressCode?: string };
    };
    const coords = item?.geometry?.coordinates;
    const title = String(item?.properties?.title || '').trim();
    if (!coords || coords.length < 2 || !title) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    results.push({
      id: `gsi-${i}-${lat.toFixed(4)}-${lng.toFixed(4)}`,
      name: title,
      address: title,
      lat,
      lng,
      source: 'gsi',
    });
  }
  return results;
}

export function saveManualGeoPoint(query: string, point: GeoPoint): void {
  const key = query.trim().toLowerCase();
  if (!key) return;
  const cache = readCache();
  cache[key] = point;
  writeCache(cache);
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceSearchResult[]> {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const seedMatches: PlaceSearchResult[] = SEED_LANDMARKS.filter(
    (s) => s.name.includes(q) || s.match.test(q)
  )
    .slice(0, 3)
    .map((s, i) => ({
      id: `seed-${i}-${s.lat}`,
      name: s.name,
      address: 'よく使うスポット（オフライン対応）',
      lat: s.lat,
      lng: s.lng,
      source: 'seed',
    }));

  try {
    const gsiRes = await fetch(
      `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`,
      { signal }
    );
    if (gsiRes.ok) {
      const gsiJson = await gsiRes.json();
      const parsed = parseGsiResponse(gsiJson);
      if (parsed.length > 0) {
        return mergeUniqueResults([...seedMatches, ...parsed]).slice(0, 8);
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  try {
    const nomRes = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=ja&q=${encodeURIComponent(q)}`,
      { signal }
    );
    if (nomRes.ok) {
      const nomJson = (await nomRes.json()) as Array<{
        place_id?: number;
        display_name?: string;
        name?: string;
        lat?: string;
        lon?: string;
      }>;
      const parsed: PlaceSearchResult[] = [];
      nomJson.forEach((item, idx) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const display = String(item.display_name || '');
        const name = String(item.name || display.split(',')[0] || q).trim();
        parsed.push({
          id: `nom-${item.place_id ?? idx}`,
          name,
          address: display,
          lat,
          lng,
          source: 'nominatim',
        });
      });
      return mergeUniqueResults([...seedMatches, ...parsed]).slice(0, 8);
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  return seedMatches;
}

function mergeUniqueResults(list: PlaceSearchResult[]): PlaceSearchResult[] {
  const out: PlaceSearchResult[] = [];
  for (const item of list) {
    const dup = out.some(
      (e) =>
        e.name === item.name ||
        (Math.abs(e.lat - item.lat) < 0.0005 && Math.abs(e.lng - item.lng) < 0.0005)
    );
    if (!dup) out.push(item);
  }
  return out;
}

export async function geocodeCard(
  card: TripCard,
  options: { forceRefresh?: boolean } = {}
): Promise<GeoPoint | null> {
  const { forceRefresh = false } = options;
  if (!forceRefresh) {
    const fromUrl = extractCoordsFromMapUrl(card.mapUrl);
    if (fromUrl) return fromUrl;
  }

  const rawQuery = String(card.mapQuery || card.title || '').trim();
  if (!rawQuery) return null;
  const hasExplicitQuery = Boolean(card.mapQuery?.trim());
  const query = card.mapQuery?.trim() || normalizeGeocodeQuery(card.title || '') || rawQuery;

  const googleLoaded = isGoogleMapsLoaded();
  const seedMatch = hasExplicitQuery
    ? matchSeedLandmark(card.mapQuery!)
    : card.title
      ? matchSeedLandmark(card.title)
      : null;

  const cacheKey = query.toLowerCase();
  const cache = readCache();
  const cached = cache[cacheKey];
  if (!forceRefresh && cached && !(googleLoaded && cached.source === 'seed')) {
    // Only guard legacy cards lacking an explicit mapQuery against distant wrong matches
    if (
      !hasExplicitQuery &&
      seedMatch &&
      Math.hypot(cached.lat - seedMatch.lat, cached.lng - seedMatch.lng) > 0.25
    ) {
      // fall through to refresh
    } else {
      return { ...cached, source: cached.source || 'cache' };
    }
  }

  // 1. Try Google Maps Geocoder first when SDK is loaded.
  // NEVER override Google Geocoder when the card has an explicit mapQuery/address!
  if (googleLoaded) {
    const fromGoogle = await geocodeWithGoogle(query);
    if (fromGoogle) {
      const isLegacyOutlier =
        !hasExplicitQuery &&
        seedMatch !== null &&
        Math.hypot(fromGoogle.lat - seedMatch.lat, fromGoogle.lng - seedMatch.lng) > 0.25;
      if (!isLegacyOutlier) {
        cache[cacheKey] = fromGoogle;
        writeCache(cache);
        return fromGoogle;
      }
      cache[cacheKey] = seedMatch;
      writeCache(cache);
      return seedMatch;
    }
  }

  // 2. Fallback to strictly unambiguous built-in landmarks when offline / no Google result
  if (seedMatch) {
    cache[cacheKey] = seedMatch;
    writeCache(cache);
    return seedMatch;
  }

  // 3. Fallback to GSI AddressSearch
  try {
    const res = await fetch(
      `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(query)}`
    );
    if (res.ok) {
      const parsed = parseGsiResponse(await res.json());
      if (parsed.length > 0) {
        const pt: GeoPoint = {
          lat: parsed[0].lat,
          lng: parsed[0].lng,
          displayName: parsed[0].name,
          source: 'gsi',
        };
        cache[cacheKey] = pt;
        writeCache(cache);
        return pt;
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ja&q=${encodeURIComponent(query)}`
    );
    if (res.ok) {
      const data = (await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
      if (data.length > 0) {
        const lat = Number(data[0].lat);
        const lng = Number(data[0].lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const pt: GeoPoint = {
            lat,
            lng,
            displayName: data[0].display_name,
            source: 'nominatim',
          };
          cache[cacheKey] = pt;
          writeCache(cache);
          return pt;
        }
      }
    }
  } catch {
    // Offline or rate-limited
  }

  return null;
}

export async function reverseGeocode(lat: number, lng: number): Promise<{ name: string; address: string }> {
  const fromGoogle = await reverseGeocodeWithGoogle(lat, lng);
  if (fromGoogle) return fromGoogle;

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&accept-language=ja&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
    );
    if (res.ok) {
      const data = (await res.json()) as { name?: string; display_name?: string };
      const address = String(data.display_name || '');
      const name = String(data.name || address.split(',')[0] || '').trim();
      if (name) return { name, address };
    }
  } catch {
    // Offline fallback below
  }
  const fallback = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return { name: `ピン (${fallback})`, address: fallback };
}
