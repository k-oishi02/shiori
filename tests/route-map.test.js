import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GEOCODE_CACHE_KEY,
  parseCoordsFromMapUrl,
  extractCardCoords,
  extractTripRegionBias,
  buildDayRouteUrl,
  latLonToWorldPixel,
  computeMapViewport,
  geocodeSpotQuery,
} from '../src/map-links.js';
import { navigationDestination } from '../src/navigation-picker.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    dump: () => Object.fromEntries(store.entries()),
  };
}

describe('Embedded Route Map & Geocoding (src/map-links.js)', () => {
  it('parseCoordsFromMapUrl extracts @lat,lon and ?q=/?ll= coordinates and rejects invalid values', () => {
    assert.deepEqual(
      parseCoordsFromMapUrl('https://www.google.com/maps/place/foo/@35.4537,139.6426,15z/data=!3m1'),
      { lat: 35.4537, lon: 139.6426 },
    );
    assert.deepEqual(
      parseCoordsFromMapUrl('https://www.google.com/maps?q=35.6545,139.7616'),
      { lat: 35.6545, lon: 139.7616 },
    );
    assert.deepEqual(
      parseCoordsFromMapUrl('https://www.google.com/maps?ll=35.3541%2C139.5313'),
      { lat: 35.3541, lon: 139.5313 },
    );
    assert.equal(parseCoordsFromMapUrl('https://www.google.com/maps?q=95.0,139.0'), null);
    assert.equal(parseCoordsFromMapUrl('https://www.google.com/maps/search/?api=1&query=yokohama'), null);
    assert.equal(parseCoordsFromMapUrl(''), null);
  });

  it('extractCardCoords prefers explicit lat/lon and falls back to mapUrl/mapQuery', () => {
    assert.deepEqual(extractCardCoords({ lat: 35.45, lon: 139.64 }), { lat: 35.45, lon: 139.64 });
    assert.deepEqual(
      extractCardCoords({ mapUrl: 'https://www.google.com/maps/@35.4537,139.6426,14z' }),
      { lat: 35.4537, lon: 139.6426 },
    );
    assert.equal(extractCardCoords({ title: '大船ルミネウィング', mapQuery: '大船ルミネウィング' }), null);
  });

  it('extractTripRegionBias averages weatherLocations and builds valid viewbox', () => {
    const bias = extractTripRegionBias({
      weatherLocations: {
        yokohama: { lat: 35.4537, lon: 139.6426 },
        tokyo: { lat: 35.6545, lon: 139.7616 },
      },
    });
    assert.ok(bias);
    assert.ok(Math.abs(bias.centerLat - 35.5541) < 0.001);
    assert.ok(Math.abs(bias.centerLon - 139.7021) < 0.001);
    const parts = bias.viewbox.split(',').map(Number);
    assert.equal(parts.length, 4);
    assert.ok(parts[0] < parts[2] && parts[1] > parts[3]);
    assert.equal(extractTripRegionBias({}), null);
  });

  it('buildDayRouteUrl creates multi-stop routes, deduplicates adjacent stops, and caps waypoints', () => {
    assert.equal(buildDayRouteUrl([]), '');
    assert.equal(
      buildDayRouteUrl([{ mapQuery: '横浜赤レンガ倉庫' }]),
      'https://www.google.com/maps/search/?api=1&query=%E6%A8%AA%E6%B5%9C%E8%B5%A4%E3%83%AC%E3%83%B3%E3%82%AC%E5%80%89%E5%BA%AB',
    );
    const dedup = buildDayRouteUrl([
      { mapQuery: '大船駅' },
      { mapQuery: '大船駅' },
      { mapQuery: '横浜スカイビル' },
      { mapQuery: '横浜赤レンガ倉庫' },
      { mapQuery: '竹芝客船ターミナル' },
    ]);
    assert.match(dedup, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=/);
    assert.ok(dedup.includes('&waypoints='));
    assert.equal(decodeURIComponent(dedup.split('&waypoints=')[1]).split('|').length, 2);

    const many = Array.from({ length: 15 }, (_, i) => ({ mapQuery: `Spot${i}` }));
    const capped = buildDayRouteUrl(many);
    assert.ok(capped.length <= 2048);
    assert.equal(decodeURIComponent(capped.split('&waypoints=')[1]).split('|').length, 9);
  });

  it('latLonToWorldPixel and computeMapViewport fit Yokohama spots and generate GSI pale tile URLs', () => {
    const wp = latLonToWorldPixel(35.4537, 139.6426, 12);
    assert.ok(wp.x > 0 && wp.y > 0);

    const single = computeMapViewport([{ cardId: 'a', lat: 35.4537, lon: 139.6426 }], 560, 280);
    assert.equal(single.zoom, 14);
    assert.ok(single.tiles.length >= 1);
    assert.match(single.tiles[0].url, /^https:\/\/cyberjapandata\.gsi\.go\.jp\/xyz\/pale\/14\/\d+\/\d+\.png$/);

    const points = [
      { cardId: '1', lat: 35.3541, lon: 139.5313 }, // Ofuna
      { cardId: '2', lat: 35.4658, lon: 139.6223 }, // Yokohama
      { cardId: '3', lat: 35.4570, lon: 139.6350 }, // Pacifico
      { cardId: '4', lat: 35.6545, lon: 139.7616 }, // Takeshiba
    ];
    const vp = computeMapViewport(points, 560, 280);
    assert.ok(vp.zoom >= 5 && vp.zoom <= 16);
    assert.equal(vp.markers.length, 4);
    for (const m of vp.markers) {
      assert.ok(m.px >= 0 && m.px <= 560, `marker ${m.cardId} px=${m.px} out of bounds`);
      assert.ok(m.py >= 0 && m.py <= 280, `marker ${m.cardId} py=${m.py} out of bounds`);
    }
    assert.equal(computeMapViewport([], 560, 280), null);
  });

  it('geocodeSpotQuery uses cache, picks closest GSI hit, falls back to Nominatim, and handles offline', async () => {
    const bias = { centerLat: 35.45, centerLon: 139.64, viewbox: '139.0,36.2,140.4,34.8' };

    // 1. Cache hit skips network
    const hitStorage = makeMemoryStorage({
      [GEOCODE_CACHE_KEY]: JSON.stringify({ 横浜駅: { lat: 35.4658, lon: 139.6223, ts: Date.now() } }),
    });
    let called = 0;
    const fromCache = await geocodeSpotQuery('横浜駅', {
      bias,
      storage: hitStorage,
      fetchImpl: async () => { called++; throw new Error('Should not fetch'); },
    });
    assert.deepEqual(fromCache, { lat: 35.4658, lon: 139.6223 });
    assert.equal(called, 0);

    // 2. GSI AddressSearch picks closest hit to bias
    const gsiStorage = makeMemoryStorage();
    const gsiHit = await geocodeSpotQuery('赤レンガ倉庫', {
      bias,
      storage: gsiStorage,
      fetchImpl: async () => ({
        ok: true,
        json: async () => [
          { geometry: { coordinates: [130.0, 33.0] } },
          { geometry: { coordinates: [139.6426, 35.4526] } },
        ],
      }),
    });
    assert.deepEqual(gsiHit, { lat: 35.4526, lon: 139.6426 });

    // 3. Nominatim fallback when GSI returns empty array
    const nomStorage = makeMemoryStorage();
    const urls = [];
    const nomHit = await geocodeSpotQuery('パシフィコ横浜', {
      bias,
      storage: nomStorage,
      fetchImpl: async url => {
        urls.push(url);
        if (url.includes('msearch.gsi.go.jp')) return { ok: true, json: async () => [] };
        return { ok: true, json: async () => [{ lat: '35.4570', lon: '139.6350' }] };
      },
    });
    assert.deepEqual(nomHit, { lat: 35.457, lon: 139.635 });
    assert.equal(urls.length, 2);
    assert.ok(urls[1].includes('nominatim.openstreetmap.org'));

    // 4. Offline returns null cleanly without throwing
    const prevNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    try {
      const offlineHit = await geocodeSpotQuery('未取得スポット', {
        bias,
        storage: makeMemoryStorage(),
        fetchImpl: async () => { throw new Error('Should not fetch offline'); },
      });
      assert.equal(offlineHit, null);
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    }
  });

  it('wires embedded route map disclosure into both participant viewer and admin editor', () => {
    const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('id="admin-route-map-disclosure"'));
    assert.ok(adminHtml.includes('id="admin-route-map-mount"'));

    const participantJs = fs.readFileSync(path.join(ROOT, 'src', 'participant-v2.js'), 'utf8');
    assert.ok(participantJs.includes('function installDayRouteMaps('));
    assert.ok(participantJs.includes('renderInteractiveRouteMap'));

    const mapLinksJs = fs.readFileSync(path.join(ROOT, 'src', 'map-links.js'), 'utf8');
    assert.doesNotMatch(mapLinksJs, /^\s*import\s+/m, 'src/map-links.js must keep zero imports');
  });

  it('navigationDestination does not parse plain integer numbers as GPS coordinates', () => {
    const dest = navigationDestination({ title: '松戸パーキング', mapQuery: '松戸パーキング 2 1' });
    assert.equal(dest.coordinates, null);
    const valid = navigationDestination({ title: '赤レンガ倉庫', mapQuery: '35.4526,139.6428' });
    assert.deepEqual(valid.coordinates, { latitude: 35.4526, longitude: 139.6428 });
  });
});
