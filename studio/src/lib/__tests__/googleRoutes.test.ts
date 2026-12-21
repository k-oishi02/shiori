// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSafeTransitDepartureDate,
  computeDayRoutes,
  decodeEncodedPolyline,
  formatRouteDistance,
  formatRouteDuration,
  searchLegRoutes,
  toMapsJsTravelMode,
} from '../googleRoutes';

const originalGoogle = (window as unknown as { google?: unknown }).google;

afterEach(() => {
  if (originalGoogle === undefined) {
    delete (window as unknown as { google?: unknown }).google;
  } else {
    (window as unknown as { google?: unknown }).google = originalGoogle;
  }
  localStorage.clear();
  vi.restoreAllMocks();
});

function setMockGoogleRoutesLibrary(
  computeRoutes: ReturnType<typeof vi.fn>
): ReturnType<typeof vi.fn> {
  const importLibrary = vi.fn().mockResolvedValue({
    Route: { computeRoutes },
  });
  (window as unknown as { google: unknown }).google = {
    maps: { importLibrary },
  };
  return importLibrary;
}

describe('googleRoutes helpers', () => {
  it('decodes canonical Google encoded polyline accurately', () => {
    const encoded = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const pts = decodeEncodedPolyline(encoded);
    expect(pts).toHaveLength(3);
    expect(pts[0].lat).toBeCloseTo(38.5, 4);
    expect(pts[0].lng).toBeCloseTo(-120.2, 4);
    expect(pts[1].lat).toBeCloseTo(40.7, 4);
    expect(pts[1].lng).toBeCloseTo(-120.95, 4);
    expect(pts[2].lat).toBeCloseTo(43.252, 4);
    expect(pts[2].lng).toBeCloseTo(-126.453, 4);
  });

  it('formats duration and distance labels cleanly in Japanese', () => {
    expect(formatRouteDuration(18)).toBe('18分');
    expect(formatRouteDuration(60)).toBe('1時間');
    expect(formatRouteDuration(85)).toBe('1時間25分');
    expect(formatRouteDistance(450)).toBe('450m');
    expect(formatRouteDistance(6420)).toBe('6.4km');
    expect(formatRouteDistance(18500)).toBe('19km');
  });

  it('maps Studio travel modes to Maps JS SDK travelMode enums', () => {
    expect(toMapsJsTravelMode('DRIVE')).toBe('DRIVING');
    expect(toMapsJsTravelMode('WALK')).toBe('WALKING');
    expect(toMapsJsTravelMode('TRANSIT')).toBe('TRANSIT');
  });

  it('returns straight-line path with zero API calls in STRAIGHT mode', async () => {
    const res = await computeDayRoutes({
      cards: [{ cardId: 'c1' }, { cardId: 'c2' }],
      geoByCardId: {
        c1: { lat: 35.4524, lng: 139.6429, source: 'url' },
        c2: { lat: 35.4519, lng: 139.6479, source: 'url' },
      },
      mode: 'STRAIGHT',
      apiKey: 'AIzaTest',
    });
    expect(res.legs).toHaveLength(0);
    expect(res.fullPath).toHaveLength(2);
    expect(res.routeError).toBeNull();
  });

  it('computes routes via Maps JS Routes library and caches legs in localStorage', async () => {
    const computeRoutes = vi.fn().mockResolvedValue({
      routes: [
        {
          durationMillis: 720000,
          distanceMeters: 2400,
          path: [
            { lat: () => 35.4524, lng: () => 139.6429 },
            { lat: () => 35.4521, lng: () => 139.6455 },
            { lat: () => 35.4519, lng: () => 139.6479 },
          ],
        },
      ],
    });
    const importLibrary = setMockGoogleRoutesLibrary(computeRoutes);

    const params = {
      cards: [{ cardId: 'c1' }, { cardId: 'c2' }],
      geoByCardId: {
        c1: { lat: 35.4524, lng: 139.6429, source: 'url' as const },
        c2: { lat: 35.4519, lng: 139.6479, source: 'url' as const },
      },
      mode: 'DRIVE' as const,
    };

    const first = await computeDayRoutes(params);
    expect(importLibrary).toHaveBeenCalledWith('routes');
    expect(computeRoutes).toHaveBeenCalledTimes(1);
    expect(computeRoutes).toHaveBeenCalledWith({
      origin: { lat: 35.4524, lng: 139.6429 },
      destination: { lat: 35.4519, lng: 139.6479 },
      travelMode: 'DRIVING',
      fields: ['path', 'durationMillis', 'distanceMeters'],
    });
    expect(first.routeError).toBeNull();
    expect(first.legs).toHaveLength(1);
    expect(first.legs[0].durationMinutes).toBe(12);
    expect(first.legs[0].distanceMeters).toBe(2400);
    expect(first.fullPath).toHaveLength(3);

    // Second call should hit localStorage cache without calling computeRoutes again
    const second = await computeDayRoutes(params);
    expect(computeRoutes).toHaveBeenCalledTimes(1);
    expect(second.routeError).toBeNull();
    expect(second.legs).toHaveLength(1);
    expect(second.fullPath).toHaveLength(3);
  });

  it('surfaces a clear Japanese message when Routes API is blocked by key restrictions', async () => {
    const computeRoutes = vi.fn().mockRejectedValue(
      Object.assign(new Error('PERMISSION_DENIED: API_KEY_SERVICE_BLOCKED'), {
        code: 'PERMISSION_DENIED',
      })
    );
    setMockGoogleRoutesLibrary(computeRoutes);

    const res = await computeDayRoutes({
      cards: [{ cardId: 'c1' }, { cardId: 'c2' }],
      geoByCardId: {
        c1: { lat: 35.4524, lng: 139.6429, source: 'url' },
        c2: { lat: 35.4519, lng: 139.6479, source: 'url' },
      },
      mode: 'WALK',
    });

    expect(res.legs).toHaveLength(0);
    expect(res.fullPath).toHaveLength(2);
    expect(res.routeError).toContain('Routes API');
    expect(res.routeError).toContain('API の制限');
  });

  it('falls back to a straight segment on unroutable legs without aborting remaining legs', async () => {
    const computeRoutes = vi
      .fn()
      .mockResolvedValueOnce({ routes: [] })
      .mockResolvedValueOnce({
        routes: [
          {
            durationMillis: 600000,
            distanceMeters: 800,
            path: [
              { lat: 35.654, lng: 139.761 },
              { lat: 35.655, lng: 139.758 },
              { lat: 35.656, lng: 139.756 },
            ],
          },
        ],
      });
    setMockGoogleRoutesLibrary(computeRoutes);

    const res = await computeDayRoutes({
      cards: [{ cardId: 'c1' }, { cardId: 'c2' }, { cardId: 'c3' }],
      geoByCardId: {
        c1: { lat: 35.4519, lng: 139.6479, source: 'url' },
        c2: { lat: 35.654, lng: 139.761, source: 'url' },
        c3: { lat: 35.656, lng: 139.756, source: 'url' },
      },
      mode: 'WALK',
    });

    expect(res.routeError).toBeNull();
    expect(res.legs).toHaveLength(1);
    expect(res.legs[0].fromCardId).toBe('c2');
    expect(res.legs[0].toCardId).toBe('c3');
    // Segment 1 (c1 -> c2: 2 pts) + Segment 2 (c2 -> c3: 3 pts minus duplicate junction = 2 pts) = 4 pts
    expect(res.fullPath).toHaveLength(4);
  });

  it('keeps in-window transit departure dates and rolls far dates to the next matching weekday', () => {
    const now = new Date(2026, 11, 21, 9, 0, 0); // Mon Dec 21, 2026
    const near = buildSafeTransitDepartureDate('2026-12-25', '14:30', now);
    expect(near?.getFullYear()).toBe(2026);
    expect(near?.getMonth()).toBe(11);
    expect(near?.getDate()).toBe(25);
    expect(near?.getHours()).toBe(14);
    expect(near?.getMinutes()).toBe(30);

    const far = buildSafeTransitDepartureDate('2027-06-05', '11:15', now); // Saturday
    expect(far).toBeDefined();
    expect(far?.getDay()).toBe(6); // Preserves Saturday
    expect(far?.getHours()).toBe(11);
    expect(far?.getMinutes()).toBe(15);
    const diffDays = ((far?.getTime() || 0) - now.getTime()) / 86_400_000;
    expect(diffDays).toBeGreaterThanOrEqual(0);
    expect(diffDays).toBeLessThanOrEqual(7.5);
  });

  it('searches leg routes across TRANSIT (train/bus/transfers), DRIVING, and WALKING', async () => {
    const computeRoutes = vi.fn().mockImplementation(async (req: { travelMode: string }) => {
      if (req.travelMode === 'TRANSIT') {
        return {
          routes: [
            {
              durationMillis: 1500000, // 25 min
              distanceMeters: 6200,
              legs: [
                {
                  steps: [
                    {
                      transitDetails: {
                        stopDetails: {
                          departureStop: { name: '横浜駅' },
                          arrivalStop: { name: '桜木町駅' },
                          departureTime: new Date(2026, 11, 21, 11, 12, 0),
                          arrivalTime: new Date(2026, 11, 21, 11, 16, 0),
                        },
                        transitLine: {
                          shortName: '京浜東北線',
                          agencies: [{ name: 'JR東日本' }],
                          vehicle: { type: 'HEAVY_RAIL' },
                        },
                        headsign: '大船',
                      },
                    },
                    {
                      transitDetails: {
                        stopDetails: {
                          departureStop: { name: '桜木町駅前' },
                          arrivalStop: { name: '赤レンガ倉庫' },
                          departureTime: new Date(2026, 11, 21, 11, 24, 0),
                          arrivalTime: new Date(2026, 11, 21, 11, 37, 0),
                        },
                        transitLine: {
                          shortName: 'あかいくつ',
                          agencies: [{ name: '横浜市営バス' }],
                          vehicle: { type: 'BUS' },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        };
      }
      if (req.travelMode === 'DRIVING') {
        return { routes: [{ durationMillis: 900000, distanceMeters: 4800 }] };
      }
      if (req.travelMode === 'WALKING') {
        return { routes: [{ durationMillis: 1800000, distanceMeters: 2100 }] };
      }
      return { routes: [] };
    });
    setMockGoogleRoutesLibrary(computeRoutes);

    const res = await searchLegRoutes({
      origin: { lat: 35.4658, lng: 139.6223, source: 'google' },
      destination: { lat: 35.4526, lng: 139.6428, source: 'google' },
      originName: '横浜駅',
      destinationName: '赤レンガ倉庫',
      tripDate: '2026-12-21',
      departureTimeHHMM: '11:10',
    });

    expect(res.error).toBeNull();
    expect(res.candidates).toHaveLength(3);
    const transit = res.candidates[0];
    expect(transit.mode).toBe('TRAIN');
    expect(transit.departure).toBe('横浜駅');
    expect(transit.arrival).toBe('赤レンガ倉庫');
    expect(transit.departureTime).toBe('11:12');
    expect(transit.arrivalTime).toBe('11:37');
    expect(transit.carrier).toBe('JR東日本');
    expect(transit.note).toContain('乗換1回');
    expect(transit.note).toContain('あかいくつ');
    expect(res.candidates[1].mode).toBe('DRIVE');
    expect(res.candidates[1].durationMinutes).toBe(15);
    expect(res.candidates[2].mode).toBe('WALK');
    expect(res.candidates[2].durationMinutes).toBe(30);
  });
});
