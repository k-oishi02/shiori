// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildFerryCurvePath, buildFlightArcPath } from '../multiModalRoutes';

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

  it('normalizes longitudes within [-180, 180] for antimeridian flight routes', () => {
    const narita = { lat: 35.772, lng: 140.3929 };
    const honolulu = { lat: 21.3187, lng: -157.9225 };
    const path = buildFlightArcPath(narita, honolulu, 20);
    expect(path).toHaveLength(21);
    for (const pt of path) {
      expect(pt.lat).toBeGreaterThanOrEqual(-90);
      expect(pt.lat).toBeLessThanOrEqual(90);
      expect(pt.lng).toBeGreaterThanOrEqual(-180);
      expect(pt.lng).toBeLessThanOrEqual(180);
    }
    expect(path[path.length - 1].lng).toBeCloseTo(honolulu.lng, 4);
  });
});
