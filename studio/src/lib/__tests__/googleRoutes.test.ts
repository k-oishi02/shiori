import { describe, expect, it } from 'vitest';
import {
  computeDayRoutes,
  decodeEncodedPolyline,
  formatRouteDistance,
  formatRouteDuration,
} from '../googleRoutes';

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
    expect(res.apiNotEnabled).toBe(false);
  });
});
