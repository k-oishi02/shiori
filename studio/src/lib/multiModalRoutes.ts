export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface OverpassWayElement {
  type: 'way';
  id: number;
  nodes?: number[];
  geometry?: Array<{ lat: number; lon: number }>;
  tags?: Record<string, string>;
}

export interface OsmRailResult {
  railPath: LatLngPoint[];
  accessWalk?: [LatLngPoint, LatLngPoint];
  egressWalk?: [LatLngPoint, LatLngPoint];
  isRealTrack: boolean;
}

interface OsmRailCacheEntry {
  path: LatLngPoint[];
  savedAt: number;
}

const OSM_RAIL_CACHE_KEY = 'shiori-osm-rail-cache-v2';
const OSM_RAIL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RAIL_MAX_CACHE_ENTRIES = 60;
const MAX_STATION_SNAP_METERS = 1800;
const MIN_RAIL_QUERY_KM = 0.15;
const MAX_RAIL_QUERY_KM = 120;
const OVERPASS_TIMEOUT_MS = 6000;

const OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function buildQuadraticCurve(
  origin: LatLngPoint,
  destination: LatLngPoint,
  ctrl: LatLngPoint,
  segments: number
): LatLngPoint[] {
  const count = Math.max(2, Math.round(segments));
  const path: LatLngPoint[] = [];
  for (let i = 0; i <= count; i += 1) {
    if (i === 0) {
      path.push({ lat: origin.lat, lng: origin.lng });
      continue;
    }
    if (i === count) {
      path.push({ lat: destination.lat, lng: destination.lng });
      continue;
    }
    const t = i / count;
    const inv = 1 - t;
    const lat = inv * inv * origin.lat + 2 * inv * t * ctrl.lat + t * t * destination.lat;
    const lng = inv * inv * origin.lng + 2 * inv * t * ctrl.lng + t * t * destination.lng;
    path.push({ lat, lng });
  }
  return path;
}

export function buildFlightArcPath(
  origin: LatLngPoint,
  destination: LatLngPoint,
  segments = 32
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const chordLen = Math.hypot(dLat, dLng);
  if (chordLen < 1e-6) {
    return [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ];
  }
  // Pick perpendicular favoring northward (positive lat) arc
  let pLat = dLng;
  let pLng = -dLat;
  if (pLat < 0 || (Math.abs(pLat) < 1e-6 && pLng < 0)) {
    pLat = -pLat;
    pLng = -pLng;
  }
  const norm = Math.hypot(pLat, pLng) || 1;
  const offset = chordLen * 0.12;
  const ctrl = {
    lat: (origin.lat + destination.lat) / 2 + (pLat / norm) * offset,
    lng: (origin.lng + destination.lng) / 2 + (pLng / norm) * offset,
  };
  return buildQuadraticCurve(origin, destination, ctrl, segments);
}

export function buildFerryCurvePath(
  origin: LatLngPoint,
  destination: LatLngPoint,
  segments = 24
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const chordLen = Math.hypot(dLat, dLng);
  if (chordLen < 1e-6) {
    return [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ];
  }
  // Favor open-water side (+lng / -lat) for Tokyo Bay & Pacific crossings
  let pLat = -dLng;
  let pLng = dLat;
  const score1 = pLng - pLat * 0.5;
  const score2 = -pLng + pLat * 0.5;
  if (score2 > score1) {
    pLat = -pLat;
    pLng = -pLng;
  }
  const norm = Math.hypot(pLat, pLng) || 1;
  const offset = chordLen * 0.16;
  const ctrl = {
    lat: (origin.lat + destination.lat) / 2 + (pLat / norm) * offset,
    lng: (origin.lng + destination.lng) / 2 + (pLng / norm) * offset,
  };
  return buildQuadraticCurve(origin, destination, ctrl, segments);
}

class MinHeap {
  private items: Array<{ node: number; dist: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: { node: number; dist: number }): void {
    this.items.push(entry);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].dist <= this.items[idx].dist) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }

  pop(): { node: number; dist: number } | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && this.items[left].dist < this.items[smallest].dist) smallest = left;
        if (right < len && this.items[right].dist < this.items[smallest].dist) smallest = right;
        if (smallest === idx) break;
        const tmp = this.items[idx];
        this.items[idx] = this.items[smallest];
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

export function findRailPathFromOverpassElements(
  elements: OverpassWayElement[],
  origin: LatLngPoint,
  destination: LatLngPoint
): LatLngPoint[] | null {
  if (!Array.isArray(elements) || elements.length === 0) return null;

  const nodeCoords = new Map<number, LatLngPoint>();
  const adjacency = new Map<number, Array<{ to: number; weight: number }>>();

  const addEdge = (a: number, b: number, weight: number) => {
    let listA = adjacency.get(a);
    if (!listA) {
      listA = [];
      adjacency.set(a, listA);
    }
    listA.push({ to: b, weight });
  };

  for (const el of elements) {
    if (!el || el.type !== 'way' || !Array.isArray(el.nodes) || !Array.isArray(el.geometry)) {
      continue;
    }
    const len = Math.min(el.nodes.length, el.geometry.length);
    for (let i = 0; i < len; i += 1) {
      const nodeId = el.nodes[i];
      const pt = el.geometry[i];
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lon)) continue;
      if (!nodeCoords.has(nodeId)) {
        nodeCoords.set(nodeId, { lat: pt.lat, lng: pt.lon });
      }
    }
    for (let i = 1; i < len; i += 1) {
      const a = el.nodes[i - 1];
      const b = el.nodes[i];
      if (a === b) continue;
      const ca = nodeCoords.get(a);
      const cb = nodeCoords.get(b);
      if (!ca || !cb) continue;
      const dist = haversineMeters(ca, cb);
      if (dist > 0) {
        addEdge(a, b, dist);
        addEdge(b, a, dist);
      }
    }
  }

  if (nodeCoords.size < 2) return null;

  let startNode: number | null = null;
  let startDist = Infinity;
  let endNode: number | null = null;
  let endDist = Infinity;

  for (const [nodeId, coord] of nodeCoords.entries()) {
    const ds = haversineMeters(origin, coord);
    if (ds < startDist) {
      startDist = ds;
      startNode = nodeId;
    }
    const de = haversineMeters(destination, coord);
    if (de < endDist) {
      endDist = de;
      endNode = nodeId;
    }
  }

  if (
    startNode === null ||
    endNode === null ||
    startDist > MAX_STATION_SNAP_METERS ||
    endDist > MAX_STATION_SNAP_METERS
  ) {
    return null;
  }

  if (startNode === endNode) {
    return null;
  }

  // Dijkstra's shortest path across railway graph
  const distMap = new Map<number, number>();
  const prevMap = new Map<number, number>();
  const heap = new MinHeap();
  distMap.set(startNode, 0);
  heap.push({ node: startNode, dist: 0 });

  while (heap.size > 0) {
    const curr = heap.pop()!;
    if (curr.dist > (distMap.get(curr.node) ?? Infinity)) continue;
    if (curr.node === endNode) break;
    const neighbors = adjacency.get(curr.node);
    if (!neighbors) continue;
    for (const edge of neighbors) {
      const nextDist = curr.dist + edge.weight;
      if (nextDist < (distMap.get(edge.to) ?? Infinity)) {
        distMap.set(edge.to, nextDist);
        prevMap.set(edge.to, curr.node);
        heap.push({ node: edge.to, dist: nextDist });
      }
    }
  }

  if (!prevMap.has(endNode)) return null;

  const rawNodes: LatLngPoint[] = [];
  let cursor: number | undefined = endNode;
  while (cursor !== undefined) {
    const coord = nodeCoords.get(cursor);
    if (coord) rawNodes.push(coord);
    if (cursor === startNode) break;
    cursor = prevMap.get(cursor);
  }
  rawNodes.reverse();
  if (rawNodes.length < 2) return null;

  // Downsample points closer than ~25m while preserving endpoints
  const simplified: LatLngPoint[] = [rawNodes[0]];
  for (let i = 1; i < rawNodes.length - 1; i += 1) {
    if (haversineMeters(simplified[simplified.length - 1], rawNodes[i]) >= 25) {
      simplified.push(rawNodes[i]);
    }
  }
  simplified.push(rawNodes[rawNodes.length - 1]);

  return simplified.length >= 2 ? simplified : null;
}

function readOsmRailCache(): Record<string, OsmRailCacheEntry> {
  try {
    const raw = localStorage.getItem(OSM_RAIL_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, OsmRailCacheEntry>) : {};
  } catch {
    return {};
  }
}

function writeOsmRailCache(cache: Record<string, OsmRailCacheEntry>): void {
  try {
    const now = Date.now();
    const fresh = Object.entries(cache)
      .filter(([, entry]) => entry && Array.isArray(entry.path) && now - entry.savedAt < OSM_RAIL_CACHE_TTL_MS)
      .slice(-OSM_RAIL_MAX_CACHE_ENTRIES);
    localStorage.setItem(OSM_RAIL_CACHE_KEY, JSON.stringify(Object.fromEntries(fresh)));
  } catch {
    // ignore storage quota errors
  }
}

function railCacheKey(a: LatLngPoint, b: LatLngPoint): string {
  return `${a.lat.toFixed(4)},${a.lng.toFixed(4)}|${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
}

function buildRailResultWithWalks(
  origin: LatLngPoint,
  destination: LatLngPoint,
  railPath: LatLngPoint[]
): OsmRailResult {
  const firstRail = railPath[0];
  const lastRail = railPath[railPath.length - 1];
  const accessWalk: [LatLngPoint, LatLngPoint] | undefined =
    haversineMeters(origin, firstRail) > 60
      ? [{ lat: origin.lat, lng: origin.lng }, { lat: firstRail.lat, lng: firstRail.lng }]
      : undefined;
  const egressWalk: [LatLngPoint, LatLngPoint] | undefined =
    haversineMeters(lastRail, destination) > 60
      ? [{ lat: lastRail.lat, lng: lastRail.lng }, { lat: destination.lat, lng: destination.lng }]
      : undefined;
  return {
    railPath,
    ...(accessWalk ? { accessWalk } : {}),
    ...(egressWalk ? { egressWalk } : {}),
    isRealTrack: true,
  };
}

export async function fetchOsmRailPath(
  origin: LatLngPoint,
  destination: LatLngPoint
): Promise<OsmRailResult> {
  const straightFallback: OsmRailResult = {
    railPath: [
      { lat: origin.lat, lng: origin.lng },
      { lat: destination.lat, lng: destination.lng },
    ],
    isRealTrack: false,
  };

  const chordKm = haversineMeters(origin, destination) / 1000;
  if (!Number.isFinite(chordKm) || chordKm < MIN_RAIL_QUERY_KM || chordKm > MAX_RAIL_QUERY_KM) {
    return straightFallback;
  }

  const key = railCacheKey(origin, destination);
  const cache = readOsmRailCache();
  const cached = cache[key];
  if (cached && Date.now() - cached.savedAt < OSM_RAIL_CACHE_TTL_MS && cached.path.length >= 2) {
    return buildRailResultWithWalks(origin, destination, cached.path);
  }

  const chordDeg = Math.hypot(destination.lat - origin.lat, destination.lng - origin.lng);
  const pad = Math.max(0.015, chordDeg * 0.25);
  const south = (Math.min(origin.lat, destination.lat) - pad).toFixed(5);
  const west = (Math.min(origin.lng, destination.lng) - pad).toFixed(5);
  const north = (Math.max(origin.lat, destination.lat) + pad).toFixed(5);
  const east = (Math.max(origin.lng, destination.lng) + pad).toFixed(5);
  const query = `[out:json][timeout:6];way["railway"~"^(rail|subway|light_rail|tram|monorail|narrow_gauge)$"]["service"!~"^(yard|siding|spur|crossover)$"](${south},${west},${north},${east});out body geom;`;
  const body = `data=${encodeURIComponent(query)}`;

  for (const mirror of OVERPASS_MIRRORS) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS)
      : null;
    try {
      const res = await fetch(mirror, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { elements?: OverpassWayElement[] };
      const railPath = findRailPathFromOverpassElements(data?.elements || [], origin, destination);
      if (railPath && railPath.length >= 2) {
        cache[key] = { path: railPath, savedAt: Date.now() };
        writeOsmRailCache(cache);
        return buildRailResultWithWalks(origin, destination, railPath);
      }
    } catch {
      // try next mirror or fall back gracefully
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  return straightFallback;
}
