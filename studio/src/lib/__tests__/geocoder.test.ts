import { describe, expect, it } from 'vitest';
import {
  buildCanonicalGoogleMapsUrl,
  extractCoordsFromMapUrl,
  geocodeCard,
  matchSeedLandmark,
  normalizeGeocodeQuery,
  parseGsiResponse,
} from '../geocoder';

describe('geocoder', () => {
  it('extracts lat/lng from common Google Maps URL formats', () => {
    expect(extractCoordsFromMapUrl('https://www.google.com/maps/@35.4526,139.6428,17z')).toEqual({
      lat: 35.4526,
      lng: 139.6428,
      source: 'url',
    });
    expect(extractCoordsFromMapUrl('https://www.google.com/maps/search/?api=1&query=35.6812,139.7671')).toEqual({
      lat: 35.6812,
      lng: 139.7671,
      source: 'url',
    });
  });

  it('matches built-in landmarks for instant offline pins', () => {
    const pt = matchSeedLandmark('パシフィコ横浜 文具女子博');
    expect(pt).not.toBeNull();
    expect(pt?.lat).toBeCloseTo(35.46, 3);
    expect(pt?.lng).toBeCloseTo(139.6353, 3);
  });

  it('resolves all 20261219 spots accurately without cross-matching', () => {
    const penno = matchSeedLandmark('大船ルミネウィング');
    expect(penno?.lat).toBeCloseTo(35.3529, 3);
    expect(penno?.lng).toBeCloseTo(139.5315, 3);

    const sky = matchSeedLandmark('横浜スカイビル');
    expect(sky?.lat).toBeCloseTo(35.4645, 3);
    expect(sky?.lng).toBeCloseTo(139.6247, 3);

    const osanbashi = matchSeedLandmark('横浜港大さん橋国際客船ターミナル');
    expect(osanbashi?.lat).toBeCloseTo(35.4519, 3);
    expect(osanbashi?.lng).toBeCloseTo(139.6479, 3);

    const terminal = matchSeedLandmark('竹芝客船ターミナル');
    const atre = matchSeedLandmark('アトレ竹芝');
    expect(terminal?.lat).toBeCloseTo(35.6541, 3);
    expect(atre?.lat).toBeCloseTo(35.656, 3);
    expect(atre?.lat).not.toBe(terminal?.lat);
  });

  it('strips parenthetical annotations and guards Osanbashi against Aomori outlier', async () => {
    expect(normalizeGeocodeQuery('横浜大さん橋（乗船受付＆ヨルノヨ2026）')).toBe('横浜大さん橋');
    const pt = await geocodeCard(
      {
        cardId: 'day1-06-osanbashi',
        title: '横浜大さん橋（乗船受付＆ヨルノヨ2026）',
        mapUrl: 'https://maps.app.goo.gl/ZdevtBy5bRCPAueq5',
      },
      { forceRefresh: true }
    );
    expect(pt).not.toBeNull();
    expect(pt?.lat).toBeCloseTo(35.4519, 3);
    expect(pt?.lng).toBeCloseTo(139.6479, 3);
  });

  it('never confuses Hakodate Kanemori Red Brick Warehouse with Yokohama Red Brick Warehouse', () => {
    expect(matchSeedLandmark('金森赤レンガ倉庫')).toBeNull();
    expect(matchSeedLandmark('北海道函館市末広町14-12 金森赤レンガ倉庫')).toBeNull();
    expect(matchSeedLandmark('長崎中華街')).toBeNull();
    expect(matchSeedLandmark('横浜赤レンガ倉庫')?.lat).toBeCloseTo(35.4524, 3);
    expect(matchSeedLandmark('横浜中華街')?.lat).toBeCloseTo(35.4426, 3);
  });

  it('builds canonical Google Maps URLs with permanent coordinates and extracts them back', async () => {
    const url = buildCanonicalGoogleMapsUrl(41.766912, 140.716885, 'ChIJ-hakodate');
    expect(url).toContain('query=41.766912,140.716885');
    expect(url).toContain('query_place_id=ChIJ-hakodate');
    const pt = await geocodeCard({
      cardId: 'hkd-01',
      title: '金森赤レンガ倉庫',
      mapQuery: '北海道函館市末広町14-12',
      mapUrl: url,
    });
    expect(pt?.lat).toBeCloseTo(41.766912, 5);
    expect(pt?.lng).toBeCloseTo(140.716885, 5);
    expect(pt?.source).toBe('url');
  });

  it('parses GSI AddressSearch GeoJSON array responses', () => {
    const res = parseGsiResponse([
      {
        geometry: { coordinates: [139.6428, 35.4526] },
        properties: { title: '横浜赤レンガ倉庫' },
      },
    ]);
    expect(res).toHaveLength(1);
    expect(res[0].name).toBe('横浜赤レンガ倉庫');
    expect(res[0].lat).toBe(35.4526);
    expect(res[0].lng).toBe(139.6428);
  });

  it('prefers !3d!4d over @lat,lng and supports + in query params', () => {
    const placeUrl =
      'https://www.google.com/maps/place/Example/@35.0000,139.0000,15z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d41.7669!4d140.7169';
    expect(extractCoordsFromMapUrl(placeUrl)).toEqual({
      lat: 41.7669,
      lng: 140.7169,
      source: 'url',
    });

    const plusUrl = 'https://www.google.com/maps/search/?api=1&query=+35.6812,+139.7671';
    expect(extractCoordsFromMapUrl(plusUrl)).toEqual({
      lat: 35.6812,
      lng: 139.7671,
      source: 'url',
    });
  });

  it('bypasses stale mapUrl coordinates when forceRefresh is true', async () => {
    const pt = await geocodeCard(
      {
        cardId: 'force-refresh-test',
        title: '横浜赤レンガ倉庫',
        mapQuery: '横浜赤レンガ倉庫',
        mapUrl: 'https://www.google.com/maps/search/?api=1&query=35.0000,135.0000',
      },
      { forceRefresh: true }
    );
    expect(pt).not.toBeNull();
    expect(pt?.lat).toBeCloseTo(35.4524, 3);
    expect(pt?.lng).toBeCloseTo(139.6424, 3);
  });
});
