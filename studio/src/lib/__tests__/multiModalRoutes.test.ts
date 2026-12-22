// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFerryCurvePath,
  buildFlightArcPath,
  fetchOsmRailPath,
  findRailPathFromOverpassElements,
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

    // Stations > 1.8km away return null
    const tooFar = findRailPathFromOverpassElements(ways, { lat: 36.0, lng: 140.0 }, dest);
    expect(tooFar).toBeNull();
  });

  it('fetchOsmRailPath queries Overpass, caches in localStorage, and falls back gracefully on failure', async () => {
    const origin = { lat: 35.4658, lng: 139.6223 };
    const dest = { lat: 35.4578, lng: 139.632 };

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
              { lat: 35.4658, lon: 139.6223 },
              { lat: 35.462, lon: 139.627 },
              { lat: 35.4578, lon: 139.632 },
            ],
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const r1 = await fetchOsmRailPath(origin, dest);
    expect(r1.isRealTrack).toBe(true);
    expect(r1.path.length).toBeGreaterThanOrEqual(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call uses localStorage cache
    const r2 = await fetchOsmRailPath(origin, dest);
    expect(r2.isRealTrack).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Failure on new leg falls back to straight segment gracefully
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const r3 = await fetchOsmRailPath(
      { lat: 35.354, lng: 139.5313 },
      { lat: 35.4658, lng: 139.6223 }
    );
    expect(r3.isRealTrack).toBe(false);
    expect(r3.path).toHaveLength(2);
  });
});
