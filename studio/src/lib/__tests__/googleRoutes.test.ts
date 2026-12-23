// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_ACTIVE_MODELS,
  buildGoogleMapsTransitUrl,
  buildSafeTransitDepartureDate,
  computeAutoMultiModalRoutes,
  computeDayRoutes,
  decodeEncodedPolyline,
  extractGeminiTextFromParts,
  fetchTransitStepsWithGemini,
  formatRouteDistance,
  formatRouteDuration,
  parseGeminiTransitCandidates,
  resolveGeminiGenerateContentEndpoints,
  resolveGeminiProviders,
  searchLegRoutes,
  searchTransitWithGemini,
  toMapsJsTravelMode,
} from '../googleRoutes';
import * as multiModalRoutes from '../multiModalRoutes';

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
        return {
          routes: [
            {
              durationMillis: 900000,
              distanceMeters: 4800,
              path: [
                { lat: 35.4658, lng: 139.6223 },
                { lat: 35.458, lng: 139.633 },
                { lat: 35.4526, lng: 139.6428 },
              ],
            },
          ],
        };
      }
      if (req.travelMode === 'WALKING') {
        return {
          routes: [
            {
              durationMillis: 1800000,
              distanceMeters: 2100,
              path: [
                { lat: 35.4658, lng: 139.6223 },
                { lat: 35.4526, lng: 139.6428 },
              ],
            },
          ],
        };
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
    expect(transit.transferCount).toBe(1);
    expect(transit.viaStops?.[0]?.name).toBe('桜木町駅');
    expect(transit.note).toContain('乗換1回');
    expect(transit.note).toContain('あかいくつ');
    expect(res.candidates[1].mode).toBe('DRIVE');
    expect(res.candidates[1].durationMinutes).toBe(15);
    expect(res.candidates[1].transferCount).toBe(0);
    expect(res.candidates[1].path).toHaveLength(3);
    expect(res.candidates[2].mode).toBe('WALK');
    expect(res.candidates[2].durationMinutes).toBe(30);
    expect(res.candidates[2].transferCount).toBe(0);
    expect(res.candidates[2].fareYen).toBe(0);
    expect(res.candidates[2].fareText).toBe('無料');
    expect(res.candidates[2].path).toHaveLength(2);
  });

  it('builds Google Maps transit URLs preferring place names and falling back to coordinates', () => {
    const withNames = new URL(
      buildGoogleMapsTransitUrl({
        origin: { lat: 41.77, lng: 140.82, source: 'google' },
        destination: { lat: 41.766, lng: 140.717, source: 'google' },
        originName: '函館空港',
        destinationName: '金森赤レンガ倉庫',
      })
    );
    expect(withNames.origin + withNames.pathname).toBe('https://www.google.com/maps/dir/');
    expect(withNames.searchParams.get('api')).toBe('1');
    expect(withNames.searchParams.get('travelmode')).toBe('transit');
    expect(withNames.searchParams.get('origin')).toBe('函館空港');
    expect(withNames.searchParams.get('destination')).toBe('金森赤レンガ倉庫');

    const withCoords = new URL(
      buildGoogleMapsTransitUrl({
        origin: { lat: 41.77, lng: 140.82, source: 'google' },
        destination: { lat: 41.766, lng: 140.717, source: 'google' },
      })
    );
    expect(withCoords.searchParams.get('origin')).toBe('41.77,140.82');
    expect(withCoords.searchParams.get('destination')).toBe('41.766,140.717');
  });

  it('parses fenced and plain Gemini JSON transit candidates and normalizes modes', () => {
    const fenced = '```json\n' + JSON.stringify({
      candidates: [
        { mode: 'SHUTTLE', label: '空港シャトルバス', carrier: '函館帝産バス', durationMinutes: 25, departure: '函館空港', arrival: '函館駅', gate: '3番のりば', note: '500円目安' },
        { mode: 'SUBWAY', label: '地下鉄南北線', durationMinutes: 9999 },
        { mode: 'SHIP', label: '連絡船', durationMinutes: 40 },
        { mode: 'BUS', label: '無効候補', durationMinutes: 0 },
        { mode: 'TRAIN', label: '4件目は切り捨て', durationMinutes: 10 },
      ],
    }) + '\n```';

    const parsed = parseGeminiTransitCandidates(fenced, '出発既定', '到着既定');
    expect(parsed).toHaveLength(3);
    expect(parsed[0].mode).toBe('BUS');
    expect(parsed[0].isAiEstimate).toBe(true);
    expect(parsed[0].summary).toBe('約25分 · AI目安');
    expect(parsed[0].transit.gate).toBe('3番のりば');
    expect(parsed[1].mode).toBe('TRAIN');
    expect(parsed[1].durationMinutes).toBe(1440);
    expect(parsed[1].departure).toBe('出発既定');
    expect(parsed[2].mode).toBe('FERRY');
  });

  it('calls Gemini API with google_search tool, retries without tools on HTTP 400, and caches results', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'BUS', label: '空港シャトルバス', carrier: '函館帝産バス', durationMinutes: 25 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const r1 = await searchTransitWithGemini({
      originName: '函館空港テスト',
      destinationName: '赤レンガ倉庫テスト',
      apiKey: 'AIzaTestKey',
      origin: { lat: 41.77, lng: 140.82, source: 'google' },
      destination: { lat: 41.766, lng: 140.717, source: 'google' },
    });
    expect(r1.error).toBeNull();
    expect(r1.candidates).toHaveLength(1);
    expect(r1.candidates[0].mode).toBe('BUS');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('AIzaTestKey');
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(firstBody.tools).toEqual([{ google_search: {} }]);
    expect(firstBody.generationConfig?.temperature).toBeUndefined();
    expect(secondBody.tools).toBeUndefined();
    expect(secondBody.generationConfig).toEqual({ responseMimeType: 'application/json' });

    // Second call hits in-memory cache
    const r2 = await searchTransitWithGemini({
      originName: '函館空港テスト',
      destinationName: '赤レンガ倉庫テスト',
      apiKey: 'AIzaTestKey',
      origin: { lat: 41.77, lng: 140.82, source: 'google' },
      destination: { lat: 41.766, lng: 140.717, source: 'google' },
    });
    expect(r2.candidates).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('routes both AQ. and AIza keys to AI Studio first with Vertex AI Express fallback using active models', () => {
    expect(GEMINI_ACTIVE_MODELS[0]).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_ACTIVE_MODELS).toContain('gemini-4-hydrogen');
    expect(GEMINI_ACTIVE_MODELS).toContain('gemini-2.5-flash-lite');

    const providers = resolveGeminiProviders();
    expect(providers[0].baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect(providers[0].isVertex).toBe(false);
    expect(providers[1].baseUrl).toBe('https://aiplatform.googleapis.com/v1/publishers/google/models');
    expect(providers[1].isVertex).toBe(true);

    const authKeyTargets = resolveGeminiGenerateContentEndpoints('AQ.Ab8RNTestKey');
    expect(authKeyTargets[0].endpoint).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(authKeyTargets[0].isVertex).toBe(false);
    expect(authKeyTargets[1].endpoint).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(authKeyTargets[1].isVertex).toBe(true);

    const customModelTargets = resolveGeminiGenerateContentEndpoints('AIzaSyTestKey', 'gemini-4-hydrogen');
    expect(customModelTargets[0].endpoint).toContain('/gemini-4-hydrogen:generateContent');
    expect(customModelTargets[1].endpoint).toContain('/gemini-4-hydrogen:generateContent');
  });

  it('calls AI Studio gemini-3.5-flash-lite with google_search and ignores thought parts for AQ. keys', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: '思考ログ {"candidates":[{"mode":"FERRY","label":"誤候補","durationMinutes":99}]}' },
                {
                  text: JSON.stringify({
                    candidates: [
                      { mode: 'TRAIN', label: 'JR函館本線', carrier: 'JR北海道', durationMinutes: 20 },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await searchTransitWithGemini({
      originName: '新函館北斗テスト',
      destinationName: '函館駅テスト',
      apiKey: 'AQ.Ab8RNTestKey',
      origin: { lat: 41.904, lng: 140.648, source: 'google' },
      destination: { lat: 41.773, lng: 140.726, source: 'google' },
    });

    expect(result.error).toBeNull();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].mode).toBe('TRAIN');
    expect(result.candidates[0].label).toBe('JR函館本線');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('AQ.Ab8RNTestKey');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.tools).toEqual([{ google_search: {} }]);
    expect(body.generationConfig?.temperature).toBeUndefined();

    expect(
      extractGeminiTextFromParts([
        { thought: true, text: 'internal' },
        { text: '{"ok":true}' },
      ])
    ).toBe('{"ok":true}');
  });

  it('retries without google_search on 403 for Free Tier keys and falls back across models on 404', async () => {
    const freeTierMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ error: { message: 'Grounding requires billing' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'BUS', label: '路線バス', carrier: '函館バス', durationMinutes: 35 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', freeTierMock);

    const freeTierResult = await searchTransitWithGemini({
      originName: '無料枠出発テスト',
      destinationName: '無料枠到着テスト',
      apiKey: 'AQ.FreeTierKey',
    });
    expect(freeTierResult.error).toBeNull();
    expect(freeTierResult.candidates).toHaveLength(1);
    expect(freeTierMock).toHaveBeenCalledTimes(2);
    expect(freeTierMock.mock.calls[0][0]).toBe(freeTierMock.mock.calls[1][0]);
    expect(JSON.parse(freeTierMock.mock.calls[1][1].body).tools).toBeUndefined();

    const modelFallbackMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'model not found' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'TRAIN', label: 'JR京浜東北線', carrier: 'JR東日本', durationMinutes: 18 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', modelFallbackMock);

    const modelFallbackResult = await searchTransitWithGemini({
      originName: 'モデル切替出発テスト',
      destinationName: 'モデル切替到着テスト',
      apiKey: 'AQ.ModelFallbackKey',
    });
    expect(modelFallbackResult.error).toBeNull();
    expect(modelFallbackResult.candidates).toHaveLength(1);
    expect(modelFallbackMock).toHaveBeenCalledTimes(2);
    expect(modelFallbackMock.mock.calls[0][0]).toContain('/gemini-3.5-flash-lite:generateContent');
    expect(modelFallbackMock.mock.calls[1][0]).toContain('/gemini-4-hydrogen:generateContent');
  });

  it('falls back to Vertex AI Express on 401/403 and surfaces API error details on final failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: { message: 'unauthorized' } }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'BUS', label: 'リムジンバス', carrier: 'テスト交通', durationMinutes: 30 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const fallbackResult = await searchTransitWithGemini({
      originName: '空港フォールバックテスト',
      destinationName: '市内フォールバックテスト',
      apiKey: 'AQ.VertexFallbackKey',
    });

    expect(fallbackResult.error).toBeNull();
    expect(fallbackResult.candidates).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
    expect(fetchMock.mock.calls[1][0]).toContain('aiplatform.googleapis.com');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).tools).toEqual([{ googleSearch: {} }]);

    const fail403Mock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'Permission denied by policy' } }),
    });
    vi.stubGlobal('fetch', fail403Mock);
    const failed403 = await searchTransitWithGemini({
      originName: '認証エラー出発テスト',
      destinationName: '認証エラー到着テスト',
      apiKey: 'AQ.InvalidKey',
    });
    // 2 calls per provider (with tools, then without tools) across 2 providers
    expect(fail403Mock).toHaveBeenCalledTimes(4);
    expect(failed403.candidates).toHaveLength(0);
    expect(failed403.error).toContain('AQ....');
    expect(failed403.error).toContain('AIza...');
    expect(failed403.error).toContain('Permission denied by policy');

    const fail404Mock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: { message: 'Model is not available' } }),
    });
    vi.stubGlobal('fetch', fail404Mock);
    const failed404 = await searchTransitWithGemini({
      originName: '404詳細出発テスト',
      destinationName: '404詳細到着テスト',
      apiKey: 'AQ.NotFoundKey',
    });
    expect(fail404Mock).toHaveBeenCalledTimes(GEMINI_ACTIVE_MODELS.length * 2);
    expect(failed404.error).toBe('Gemini API エラー (HTTP 404: Model is not available)');
  });

  it('retries without google_search on 429, falls back across models on 429, and avoids Vertex AI when AI Studio hits quota', async () => {
    // Case 1: Free Tier grounding returns 429 -> retry same model without tools -> 200
    const grounding429Mock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Quota exceeded for grounding limit: 0' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'BUS', label: '空港連絡バス', carrier: 'テストバス', durationMinutes: 22 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', grounding429Mock);

    const grounding429Result = await searchTransitWithGemini({
      originName: '無料429解除出発テスト',
      destinationName: '無料429解除到着テスト',
      apiKey: 'AQ.FreeTier429Key',
    });
    expect(grounding429Result.error).toBeNull();
    expect(grounding429Result.candidates).toHaveLength(1);
    expect(grounding429Mock).toHaveBeenCalledTimes(2);
    expect(grounding429Mock.mock.calls[0][0]).toBe(grounding429Mock.mock.calls[1][0]);
    expect(JSON.parse(grounding429Mock.mock.calls[0][1].body).tools).toEqual([{ google_search: {} }]);
    expect(JSON.parse(grounding429Mock.mock.calls[1][1].body).tools).toBeUndefined();

    // Case 2: First model hits 429 even without tools -> tries next model on same provider -> 200
    const model429Mock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Rate limit exceeded on flash-lite' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Rate limit exceeded on flash-lite' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      candidates: [
                        { mode: 'TRAIN', label: 'JR山手線', carrier: 'JR東日本', durationMinutes: 15 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', model429Mock);

    const model429Result = await searchTransitWithGemini({
      originName: 'モデル429切替出発テスト',
      destinationName: 'モデル429切替到着テスト',
      apiKey: 'AQ.Model429Key',
    });
    expect(model429Result.error).toBeNull();
    expect(model429Result.candidates).toHaveLength(1);
    expect(model429Mock).toHaveBeenCalledTimes(3);
    expect(model429Mock.mock.calls[0][0]).toContain('/gemini-3.5-flash-lite:generateContent');
    expect(model429Mock.mock.calls[1][0]).toContain('/gemini-3.5-flash-lite:generateContent');
    expect(model429Mock.mock.calls[2][0]).toContain('/gemini-4-hydrogen:generateContent');
    expect(model429Mock.mock.calls[2][0]).toContain('generativelanguage.googleapis.com');

    // Case 3: All models on AI Studio hit 429 -> do not call Vertex AI, include error.message detail
    const all429Mock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'RESOURCE_EXHAUSTED: limit: 0' } }),
    });
    vi.stubGlobal('fetch', all429Mock);

    const all429Result = await searchTransitWithGemini({
      originName: '全滅429出発テスト',
      destinationName: '全滅429到着テスト',
      apiKey: 'AQ.All429Key',
    });
    expect(all429Mock).toHaveBeenCalledTimes(GEMINI_ACTIVE_MODELS.length * 2);
    for (const call of all429Mock.mock.calls) {
      expect(call[0]).toContain('generativelanguage.googleapis.com');
    }
    expect(all429Result.candidates).toHaveLength(0);
    expect(all429Result.error).toBe(
      'Gemini APIの利用上限に達しました。少し待って再度お試しください。（RESOURCE_EXHAUSTED: limit: 0）'
    );
  });

  it('parses fare, transferCount, highlight, viaStops, and filters out-of-region hallucinated coordinates', () => {
    const origin = { lat: 41.77, lng: 140.82, source: 'google' as const };
    const destination = { lat: 41.766, lng: 140.717, source: 'google' as const };
    const raw = JSON.stringify({
      candidates: [
        {
          mode: 'BUS',
          label: '空港シャトルバス',
          carrier: '函館帝産バス',
          durationMinutes: 25,
          fareYen: 500,
          transferCount: 0,
          highlight: '乗換なし直通',
          viaStops: [
            { name: '五稜郭', lat: 41.796, lng: 140.757 },
            { name: '誤座標ストップ', lat: 35.681, lng: 139.767 },
          ],
          note: 'スーツケース持込可',
        },
      ],
    });

    const parsed = parseGeminiTransitCandidates(raw, '函館空港', '赤レンガ倉庫', origin, destination);
    expect(parsed).toHaveLength(1);
    const c = parsed[0];
    expect(c.fareYen).toBe(500);
    expect(c.fareText).toBe('約500円');
    expect(c.transferCount).toBe(0);
    expect(c.highlight).toBe('乗換なし直通');
    expect(c.viaStops).toHaveLength(2);
    expect(c.viaStops?.[0]).toEqual({ name: '五稜郭', lat: 41.796, lng: 140.757 });
    // Hallucinated Tokyo coordinate stripped while preserving stop name
    expect(c.viaStops?.[1]).toEqual({ name: '誤座標ストップ' });
    // Path connects origin -> valid viaStop -> destination
    expect(c.path).toEqual([
      { lat: 41.77, lng: 140.82 },
      { lat: 41.796, lng: 140.757 },
      { lat: 41.766, lng: 140.717 },
    ]);
    // Ticket note retains structured comparison info
    expect(c.transit.note).toContain('約500円');
    expect(c.transit.note).toContain('直通');
    expect(c.transit.note).toContain('五稜郭');
  });

  it('parses sequential route steps from Gemini transit candidates onto transit.routeSteps', () => {
    const raw = JSON.stringify({
      candidates: [
        {
          mode: 'TRAIN',
          label: 'JR東海道線',
          carrier: 'JR東日本',
          durationMinutes: 20,
          departure: '大船駅',
          arrival: '横浜駅',
          steps: [
            { mode: 'WALK', fromName: '大船ルミネ', toName: '大船駅' },
            { mode: 'TRAIN', fromName: '大船駅', toName: '横浜駅', lineName: 'JR東海道線' },
            { mode: 'WALK', fromName: '横浜駅', toName: '横浜スカイビル' },
          ],
        },
      ],
    });
    const parsed = parseGeminiTransitCandidates(raw, '大船ルミネ', '横浜スカイビル');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].transit.routeSteps).toEqual([
      { mode: 'WALK', fromName: '大船ルミネ', toName: '大船駅' },
      { mode: 'TRAIN', fromName: '大船駅', toName: '横浜駅', lineName: 'JR東海道線' },
      { mode: 'WALK', fromName: '横浜駅', toName: '横浜スカイビル' },
    ]);
  });

  it('guides Overpass rail tracing strictly between geocoded station coordinates from routeSteps', async () => {
    const ofunaStation = { lat: 35.3541, lng: 139.5313 };
    const yokohamaStation = { lat: 35.4658, lng: 139.6223 };
    const spotA = { lat: 35.3529, lng: 139.5315, source: 'seed' as const };
    const spotB = { lat: 35.4645, lng: 139.6247, source: 'seed' as const };

    const railSpy = vi.spyOn(multiModalRoutes, 'fetchOsmRailPath').mockResolvedValueOnce({
      railPath: [ofunaStation, { lat: 35.41, lng: 139.57 }, yokohamaStation],
      isRealTrack: true,
    });

    const result = await computeAutoMultiModalRoutes({
      cards: [
        {
          cardId: 'c1',
          title: 'Penno Penna',
          time: '10:00-10:50',
          badge: 'SHOP',
          desc: '',
        },
        {
          cardId: 'c2',
          title: 'ポケモンセンターヨコハマ',
          time: '11:10-12:00',
          badge: 'SHOP',
          desc: '',
          transit: {
            mode: 'TRAIN',
            serviceName: 'JR東海道線',
            routeSteps: [
              { mode: 'WALK', fromName: 'Penno Penna', toName: '大船駅' },
              { mode: 'TRAIN', fromName: '大船駅', toName: '横浜駅', lineName: 'JR東海道線' },
              { mode: 'WALK', fromName: '横浜駅', toName: 'ポケモンセンターヨコハマ' },
            ],
          },
        },
      ],
      geoByCardId: { c1: spotA, c2: spotB },
    });

    expect(railSpy).toHaveBeenCalledTimes(1);
    expect(railSpy).toHaveBeenCalledWith(ofunaStation, yokohamaStation);
    expect(result.segments.map((s) => s.transitMode)).toEqual(['WALK', 'TRAIN', 'WALK']);
    expect(result.segments[1].isRealTrack).toBe(true);
    expect(result.segments[0].path[0]).toEqual({ lat: spotA.lat, lng: spotA.lng });
    expect(result.segments[2].path[result.segments[2].path.length - 1]).toEqual({
      lat: spotB.lat,
      lng: spotB.lng,
    });
  });

  it('uses departure/arrival station names without Gemini calls to split WALK -> TRAIN -> WALK', async () => {
    const ofunaStation = { lat: 35.3541, lng: 139.5313 };
    const yokohamaStation = { lat: 35.4658, lng: 139.6223 };
    const spotA = { lat: 35.3529, lng: 139.5315, source: 'seed' as const };
    const spotB = { lat: 35.4645, lng: 139.6247, source: 'seed' as const };

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const railSpy = vi.spyOn(multiModalRoutes, 'fetchOsmRailPath').mockResolvedValueOnce({
      railPath: [ofunaStation, yokohamaStation],
      isRealTrack: true,
    });

    const result = await computeAutoMultiModalRoutes({
      cards: [
        {
          cardId: 'd1',
          title: 'Penno Penna',
          time: '10:00-10:50',
          badge: 'SHOP',
          desc: '',
        },
        {
          cardId: 'd2',
          title: 'ポケモンセンターヨコハマ',
          time: '11:10-12:00',
          badge: 'SHOP',
          desc: '',
          transit: {
            mode: 'TRAIN',
            departure: '大船駅',
            arrival: '横浜駅',
          },
        },
      ],
      geoByCardId: { d1: spotA, d2: spotB },
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(railSpy).toHaveBeenCalledTimes(1);
    expect(railSpy).toHaveBeenCalledWith(ofunaStation, yokohamaStation);
    expect(result.segments.map((s) => s.transitMode)).toEqual(['WALK', 'TRAIN', 'WALK']);
    expect(result.segments[1].isRealTrack).toBe(true);
  });

  it('fetchTransitStepsWithGemini decomposes a leg via Gemini and caches steps in localStorage', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    steps: [
                      { mode: 'WALK', fromName: '大船ルミネ', toName: '大船駅' },
                      { mode: 'TRAIN', fromName: '大船駅', toName: '横浜駅', lineName: 'JR東海道線' },
                      { mode: 'WALK', fromName: '横浜駅', toName: '横浜スカイビル' },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const params = {
      originName: '大船ルミネ',
      destinationName: '横浜スカイビル',
      origin: { lat: 35.3529, lng: 139.5315, source: 'seed' as const },
      destination: { lat: 35.4645, lng: 139.6247, source: 'seed' as const },
      transit: { mode: 'TRAIN' as const },
      apiKey: 'AQ.StepsTestKey',
    };

    const first = await fetchTransitStepsWithGemini(params);
    expect(first).toEqual([
      { mode: 'WALK', fromName: '大船ルミネ', toName: '大船駅' },
      { mode: 'TRAIN', fromName: '大船駅', toName: '横浜駅', lineName: 'JR東海道線' },
      { mode: 'WALK', fromName: '横浜駅', toName: '横浜スカイビル' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('shiori-ai-leg-steps-v1')).toContain('大船駅');

    const second = await fetchTransitStepsWithGemini(params);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
