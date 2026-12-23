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

export interface OverpassNodeElement {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

export type OverpassElement = OverpassWayElement | OverpassNodeElement;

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

const OSM_RAIL_CACHE_KEY = 'shiori-osm-rail-cache-v3';
const OSM_RAIL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RAIL_MAX_CACHE_ENTRIES = 60;
const MAX_STATION_SNAP_METERS = 3000;
const MIN_WALK_SPLIT_METERS = 35;
const TRANSFER_BRIDGE_METERS = 250;
const TRANSFER_BRIDGE_PENALTY_METERS = 600;
const STATION_SNAP_SEARCH_RADIUS_METERS = 350;
const STATION_PREFERENCE_MARGIN_METERS = 600;
const MIN_RAIL_QUERY_KM = 0.15;
const MAX_RAIL_QUERY_KM = 120;
const OVERPASS_TIMEOUT_MS = 9000;
const OVERPASS_QUEUE_SPACING_MS = 50;
const OVERPASS_RETRY_BACKOFF_MS = 300;

const OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

const inFlightRailRequests = new Map<string, Promise<OsmRailResult>>();
let overpassQueue: Promise<void> = Promise.resolve();

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueOverpass<T>(task: () => Promise<T>): Promise<T> {
  const run = overpassQueue.then(task, task);
  overpassQueue = run.then(
    () => delayMs(OVERPASS_QUEUE_SPACING_MS),
    () => delayMs(OVERPASS_QUEUE_SPACING_MS)
  );
  return run;
}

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
  elements: OverpassElement[],
  origin: LatLngPoint,
  destination: LatLngPoint
): LatLngPoint[] | null {
  if (!Array.isArray(elements) || elements.length === 0) return null;

  const nodeCoords = new Map<number, LatLngPoint>();
  const adjacency = new Map<number, Array<{ to: number; weight: number }>>();
  const stations: LatLngPoint[] = [];

  const addEdge = (a: number, b: number, weight: number) => {
    let listA = adjacency.get(a);
    if (!listA) {
      listA = [];
      adjacency.set(a, listA);
    }
    listA.push({ to: b, weight });
  };

  for (const el of elements) {
    if (!el) continue;
    if (el.type === 'node') {
      if (Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
        stations.push({ lat: el.lat, lng: el.lon });
      }
      continue;
    }
    if (el.type !== 'way' || !Array.isArray(el.nodes) || !Array.isArray(el.geometry)) {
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

  const findClosestTrackNode = (
    target: LatLngPoint,
    maxDist: number
  ): { nodeId: number | null; dist: number } => {
    let bestNode: number | null = null;
    let bestDist = Infinity;
    for (const [nodeId, coord] of nodeCoords.entries()) {
      const d = haversineMeters(target, coord);
      if (d < bestDist) {
        bestDist = d;
        bestNode = nodeId;
      }
    }
    if (bestNode === null || bestDist > maxDist) {
      return { nodeId: null, dist: Infinity };
    }
    return { nodeId: bestNode, dist: bestDist };
  };

  const pickEndpointTrackNode = (target: LatLngPoint): number | null => {
    const direct = findClosestTrackNode(target, Infinity);
    let nearestStation: LatLngPoint | null = null;
    let nearestStationDist = Infinity;
    for (const st of stations) {
      const d = haversineMeters(target, st);
      if (d < nearestStationDist) {
        nearestStationDist = d;
        nearestStation = st;
      }
    }
    if (
      nearestStation &&
      nearestStationDist <= Math.min(MAX_STATION_SNAP_METERS, direct.dist + STATION_PREFERENCE_MARGIN_METERS)
    ) {
      const nearStationTrack = findClosestTrackNode(nearestStation, STATION_SNAP_SEARCH_RADIUS_METERS);
      if (nearStationTrack.nodeId !== null) {
        return nearStationTrack.nodeId;
      }
    }
    return direct.nodeId;
  };

  const startNode = pickEndpointTrackNode(origin);
  const endNode = pickEndpointTrackNode(destination);

  if (startNode === null || endNode === null || startNode === endNode) {
    return null;
  }

  const startCoord = nodeCoords.get(startNode);
  const endCoord = nodeCoords.get(endNode);
  if (
    !startCoord ||
    !endCoord ||
    haversineMeters(origin, startCoord) > MAX_STATION_SNAP_METERS ||
    haversineMeters(destination, endCoord) > MAX_STATION_SNAP_METERS
  ) {
    return null;
  }

  // Compute connected components via BFS to bridge parallel tracks / transfer stations only when needed
  const compOf = new Map<number, number>();
  let nextCompId = 0;
  for (const nodeId of nodeCoords.keys()) {
    if (compOf.has(nodeId)) continue;
    const compId = nextCompId++;
    const queue: number[] = [nodeId];
    compOf.set(nodeId, compId);
    for (let qi = 0; qi < queue.length; qi += 1) {
      const cur = queue[qi];
      const neighbors = adjacency.get(cur);
      if (!neighbors) continue;
      for (const edge of neighbors) {
        if (!compOf.has(edge.to)) {
          compOf.set(edge.to, compId);
          queue.push(edge.to);
        }
      }
    }
  }

  if (compOf.get(startNode) !== compOf.get(endNode)) {
    const cellSize = 0.0025; // ~250m grid cells
    const grid = new Map<string, number[]>();
    const cellKey = (latIdx: number, lngIdx: number) => `${latIdx}:${lngIdx}`;

    for (const [nodeId, coord] of nodeCoords.entries()) {
      const key = cellKey(Math.floor(coord.lat / cellSize), Math.floor(coord.lng / cellSize));
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(nodeId);
    }

    const bestBridgeByCellPair = new Map<string, { u: number; v: number; dist: number }>();

    for (const [u, cu] of nodeCoords.entries()) {
      const cU = compOf.get(u);
      if (cU === undefined) continue;
      const baseLat = Math.floor(cu.lat / cellSize);
      const baseLng = Math.floor(cu.lng / cellSize);

      for (let dLat = -1; dLat <= 1; dLat += 1) {
        for (let dLng = -1; dLng <= 1; dLng += 1) {
          const bucket = grid.get(cellKey(baseLat + dLat, baseLng + dLng));
          if (!bucket) continue;
          for (const v of bucket) {
            const cV = compOf.get(v);
            if (cV === undefined || cU >= cV) continue;
            const cv = nodeCoords.get(v);
            if (!cv) continue;
            const dist = haversineMeters(cu, cv);
            if (dist > TRANSFER_BRIDGE_METERS) continue;
            const midLat = Math.floor(((cu.lat + cv.lat) / 2) / cellSize);
            const midLng = Math.floor(((cu.lng + cv.lng) / 2) / cellSize);
            const bridgeKey = `${cU}:${cV}:${midLat}:${midLng}`;
            const existing = bestBridgeByCellPair.get(bridgeKey);
            if (!existing || dist < existing.dist) {
              bestBridgeByCellPair.set(bridgeKey, { u, v, dist });
            }
          }
        }
      }
    }

    for (const bridge of bestBridgeByCellPair.values()) {
      const weight = bridge.dist + TRANSFER_BRIDGE_PENALTY_METERS;
      addEdge(bridge.u, bridge.v, weight);
      addEdge(bridge.v, bridge.u, weight);
    }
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

  if (simplified.length < 2) return null;
  let totalRailMeters = 0;
  for (let i = 1; i < simplified.length; i += 1) {
    totalRailMeters += haversineMeters(simplified[i - 1], simplified[i]);
  }
  return totalRailMeters >= 50 ? simplified : null;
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
    haversineMeters(origin, firstRail) > MIN_WALK_SPLIT_METERS
      ? [{ lat: origin.lat, lng: origin.lng }, { lat: firstRail.lat, lng: firstRail.lng }]
      : undefined;
  const egressWalk: [LatLngPoint, LatLngPoint] | undefined =
    haversineMeters(lastRail, destination) > MIN_WALK_SPLIT_METERS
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

  const existing = inFlightRailRequests.get(key);
  if (existing) {
    return existing;
  }

  const chordDeg = Math.hypot(destination.lat - origin.lat, destination.lng - origin.lng);
  const pad = Math.max(0.015, chordDeg * 0.25);
  const south = (Math.min(origin.lat, destination.lat) - pad).toFixed(5);
  const west = (Math.min(origin.lng, destination.lng) - pad).toFixed(5);
  const north = (Math.max(origin.lat, destination.lat) + pad).toFixed(5);
  const east = (Math.max(origin.lng, destination.lng) + pad).toFixed(5);
  const query = `[out:json][timeout:8];(way["railway"~"^(rail|subway|light_rail|tram|monorail|narrow_gauge)$"]["service"!~"^(yard|siding|spur|crossover)$"](${south},${west},${north},${east});node["railway"~"^(station|halt|tram_stop)$"](${south},${west},${north},${east}););out body geom;`;
  const body = `data=${encodeURIComponent(query)}`;

  const requestPromise = enqueueOverpass(async (): Promise<OsmRailResult> => {
    for (let mi = 0; mi < OVERPASS_MIRRORS.length; mi += 1) {
      const mirror = OVERPASS_MIRRORS[mi];
      const maxAttempts = mi === OVERPASS_MIRRORS.length - 1 ? 2 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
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
          if (res.status === 429 || res.status === 504) {
            await delayMs(OVERPASS_RETRY_BACKOFF_MS);
            continue;
          }
          if (!res.ok) break;
          const data = (await res.json()) as { elements?: OverpassElement[] };
          const railPath = findRailPathFromOverpassElements(data?.elements || [], origin, destination);
          if (railPath && railPath.length >= 2) {
            const latestCache = readOsmRailCache();
            latestCache[key] = { path: railPath, savedAt: Date.now() };
            writeOsmRailCache(latestCache);
            return buildRailResultWithWalks(origin, destination, railPath);
          }
          break;
        } catch {
          // try next mirror or fall back gracefully
          break;
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
      }
    }
    return straightFallback;
  }).finally(() => {
    inFlightRailRequests.delete(key);
  });

  inFlightRailRequests.set(key, requestPromise);
  return requestPromise;
}
