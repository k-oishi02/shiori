// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFerryCurvePath,
  buildFlightArcPath,
  fetchOsmRailPath,
  findRailPathFromOverpassElements,
  type OverpassElement,
  type OverpassWayElement,
} from '../multiModalRoutes';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('multiModalRoutes helpers', () => {
  it('buildFlightArcPath preserves endpoints and curves away from the straight chord', () => {
    const origin = { lat: 35.5494, lng: 139.7798 };
    const dest = { lat: 41.77, lng: 140.82 };
    const path = buildFlightArcPath(origin, dest, 16);

    expect(path).toHaveLength(17);
    expect(path[0]).toEqual(origin);
    expect(path[path.length - 1]).toEqual(dest);

    const midChordLat = (origin.lat + dest.lat) / 2;
    const midChordLng = (origin.lng + dest.lng) / 2;
    const mid = path[8];
    expect(Math.hypot(mid.lat - midChordLat, mid.lng - midChordLng)).toBeGreaterThan(0.1);
  });

  it('buildFerryCurvePath bows eastward over Tokyo Bay for Yokohama -> Takeshiba', () => {
    const yokohama = { lat: 35.452, lng: 139.648 };
    const takeshiba = { lat: 35.654, lng: 139.761 };
    const path = buildFerryCurvePath(yokohama, takeshiba, 16);

    expect(path).toHaveLength(17);
    expect(path[0]).toEqual(yokohama);
    expect(path[path.length - 1]).toEqual(takeshiba);

    const midChordLng = (yokohama.lng + takeshiba.lng) / 2;
    expect(path[8].lng).toBeGreaterThan(midChordLng + 0.01);
  });

  it('findRailPathFromOverpassElements picks shortest connected track and returns null when far', () => {
    const origin = { lat: 35.4658, lng: 139.6223 };
    const dest = { lat: 35.4578, lng: 139.632 };

    const ways: OverpassWayElement[] = [
      {
        type: 'way',
        id: 1,
        nodes: [10, 11, 12],
        geometry: [
          { lat: 35.4658, lon: 139.6223 },
          { lat: 35.4618, lon: 139.6272 },
          { lat: 35.4578, lon: 139.632 },
        ],
      },
      {
        type: 'way',
        id: 2,
        nodes: [10, 20, 12],
        geometry: [
          { lat: 35.4658, lon: 139.6223 },
          { lat: 35.475, lon: 139.64 },
          { lat: 35.4578, lon: 139.632 },
        ],
      },
      // Disconnected spur
      {
        type: 'way',
        id: 3,
        nodes: [99, 100],
        geometry: [
          { lat: 35.5, lon: 139.7 },
          { lat: 35.505, lon: 139.705 },
        ],
      },
    ];

    const railPath = findRailPathFromOverpassElements(ways, origin, dest);
    expect(railPath).not.toBeNull();
    expect(railPath!.some((p) => Math.abs(p.lat - 35.4618) < 0.0005)).toBe(true);
    expect(railPath!.some((p) => Math.abs(p.lat - 35.475) < 0.001)).toBe(false);

    // Stations > 3.0km away return null
    const tooFar = findRailPathFromOverpassElements(ways, { lat: 36.0, lng: 140.0 }, dest);
    expect(tooFar).toBeNull();
  });

  it('bridges disconnected parallel or transfer railway components within 250m', () => {
    // Disjoint JR line and Subway line meeting ~80m apart at a transfer station
    const elements: OverpassElement[] = [
      {
        type: 'way',
        id: 101,
        nodes: [1, 2, 3],
        geometry: [
          { lat: 35.47, lon: 139.62 },
          { lat: 35.4658, lon: 139.6223 },
          { lat: 35.462, lon: 139.624 },
        ],
      },
      {
        type: 'way',
        id: 202,
        nodes: [11, 12, 13],
        geometry: [
          { lat: 35.4658, lon: 139.6231 }, // ~73m east of node 2
          { lat: 35.461, lon: 139.628 },
          { lat: 35.457, lon: 139.633 },
        ],
      },
    ];

    const path = findRailPathFromOverpassElements(
      elements,
      { lat: 35.47, lng: 139.62 },
      { lat: 35.457, lng: 139.633 }
    );
    expect(path).not.toBeNull();
    expect(path![0]).toEqual({ lat: 35.47, lng: 139.62 });
    expect(path![path!.length - 1]).toEqual({ lat: 35.457, lng: 139.633 });
    expect(path!.length).toBeGreaterThanOrEqual(4);
  });

  it('snaps endpoint to the nearest railway=station node instead of a closer tunnel segment', async () => {
    // Railway runs past origin (~20m away), while the actual station node is ~220m north
    const tunnelNode = { lat: 35.46, lon: 139.62 };
    const stationTrackNode = { lat: 35.462, lon: 139.62 };
    const destStationNode = { lat: 35.47, lon: 139.62 };

    const elements: OverpassElement[] = [
      {
        type: 'way',
        id: 1,
        nodes: [1, 2, 3],
        geometry: [tunnelNode, stationTrackNode, destStationNode],
      },
      {
        type: 'node',
        id: 500,
        lat: 35.462,
        lon: 139.6202,
        tags: { railway: 'station', name: 'テスト駅' },
      },
      {
        type: 'node',
        id: 501,
        lat: 35.47,
        lon: 139.6201,
        tags: { railway: 'station', name: '到着駅' },
      },
    ];

    const originSpot = { lat: 35.46, lng: 139.6202 }; // ~18m from tunnel, ~222m from station
    const destSpot = { lat: 35.47, lng: 139.62 };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ elements }),
      })
    );

    const res = await fetchOsmRailPath(originSpot, destSpot);
    expect(res.isRealTrack).toBe(true);
    expect(res.railPath[0]).toEqual({ lat: stationTrackNode.lat, lng: stationTrackNode.lon });
    expect(res.accessWalk).toEqual([
      originSpot,
      { lat: stationTrackNode.lat, lng: stationTrackNode.lon },
    ]);
  });

  it('splits accessWalk and egressWalk when distance from snapped rail node is between 35m and 60m', async () => {
    const railStart = { lat: 35.4658, lon: 139.6223 };
    const railEnd = { lat: 35.4578, lon: 139.632 };
    // ~45m north of railStart (~0.000405 deg lat) and ~45m south of railEnd
    const spotOrigin = { lat: 35.4658 + 0.000405, lng: 139.6223 };
    const spotDest = { lat: 35.4578 - 0.000405, lng: 139.632 };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          elements: [
            {
              type: 'way',
              id: 1,
              nodes: [1, 2],
              geometry: [railStart, railEnd],
            },
          ],
        }),
      })
    );

    const res = await fetchOsmRailPath(spotOrigin, spotDest);
    expect(res.isRealTrack).toBe(true);
    expect(res.accessWalk).toEqual([spotOrigin, { lat: railStart.lat, lng: railStart.lon }]);
    expect(res.egressWalk).toEqual([{ lat: railEnd.lat, lng: railEnd.lon }, spotDest]);
  });

  it('serializes distinct Overpass fetches so at most one request is in-flight at a time', async () => {
    let active = 0;
    let maxActive = 0;

    const fetchMock = vi.fn().mockImplementation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ elements: [] }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await Promise.all([
      fetchOsmRailPath({ lat: 35.4658, lng: 139.6223 }, { lat: 35.4578, lng: 139.632 }),
      fetchOsmRailPath({ lat: 35.354, lng: 139.5313 }, { lat: 35.4437, lng: 139.638 }),
    ]);

    expect(maxActive).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(4); // 2 legs x 2 mirrors, strictly serialized
  });

  it('fetchOsmRailPath splits walk access/egress from railPath, caches in localStorage, and falls back gracefully', async () => {
    const stationOrigin = { lat: 35.4658, lng: 139.6223 };
    const stationDest = { lat: 35.4578, lng: 139.632 };
    // Spots ~300m away from the railway tracks
    const spotOrigin = { lat: 35.4685, lng: 139.6223 };
    const spotDest = { lat: 35.4551, lng: 139.632 };

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        elements: [
          {
            type: 'way',
            id: 1,
            nodes: [1, 2, 3],
            geometry: [
              { lat: stationOrigin.lat, lon: stationOrigin.lng },
              { lat: 35.462, lon: 139.627 },
              { lat: stationDest.lat, lon: stationDest.lng },
            ],
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const r1 = await fetchOsmRailPath(spotOrigin, spotDest);
    expect(r1.isRealTrack).toBe(true);
    // railPath contains strictly the railway track nodes
    expect(r1.railPath).toHaveLength(3);
    expect(r1.railPath[0]).toEqual(stationOrigin);
    expect(r1.railPath[r1.railPath.length - 1]).toEqual(stationDest);
    // walk approaches are returned separately
    expect(r1.accessWalk).toEqual([spotOrigin, stationOrigin]);
    expect(r1.egressWalk).toEqual([stationDest, spotDest]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call uses localStorage cache
    const r2 = await fetchOsmRailPath(spotOrigin, spotDest);
    expect(r2.isRealTrack).toBe(true);
    expect(r2.accessWalk).toEqual([spotOrigin, stationOrigin]);
    expect(r2.egressWalk).toEqual([stationDest, spotDest]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Failure on new leg falls back to straight segment gracefully
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const r3 = await fetchOsmRailPath(
      { lat: 35.354, lng: 139.5313 },
      { lat: 35.4658, lng: 139.6223 }
    );
    expect(r3.isRealTrack).toBe(false);
    expect(r3.railPath).toHaveLength(2);
    expect(r3.accessWalk).toBeUndefined();
    expect(r3.egressWalk).toBeUndefined();
  });
});
