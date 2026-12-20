import { describe, expect, it } from 'vitest';
import { extractCoordsFromMapUrl, matchSeedLandmark, parseGsiResponse } from '../geocoder';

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
    expect(pt?.lat).toBeCloseTo(35.4581, 3);
    expect(pt?.lng).toBeCloseTo(139.6368, 3);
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
});
