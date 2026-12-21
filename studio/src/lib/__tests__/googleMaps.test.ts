import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearGoogleMapsApiKey,
  getStoredGoogleMapsApiKey,
  inferBadgeFromGoogleTypes,
  saveGoogleMapsApiKey,
  SHIORI_PALE_MAP_STYLES,
} from '../googleMaps';
import { formatDistanceLabel, haversineDistanceKm } from '../googlePlaces';

describe('googleMaps helpers', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });

  it('stores, reads, and clears Google Maps API key in localStorage', () => {
    expect(getStoredGoogleMapsApiKey()).toBe('');
    saveGoogleMapsApiKey('  AIzaTestKey123  ');
    expect(getStoredGoogleMapsApiKey()).toBe('AIzaTestKey123');
    clearGoogleMapsApiKey();
    expect(getStoredGoogleMapsApiKey()).toBe('');
  });

  it('infers SHIORI badges accurately from Google Place types and hub names', () => {
    expect(inferBadgeFromGoogleTypes(['cafe', 'food'])).toBe('CAFE');
    expect(inferBadgeFromGoogleTypes(['restaurant', 'point_of_interest'])).toBe('GOURMET');
    expect(inferBadgeFromGoogleTypes(['hotel', 'lodging'])).toBe('HOTEL');
    expect(inferBadgeFromGoogleTypes(['train_station', 'transit_station'])).toBe('TRAIN');
    expect(inferBadgeFromGoogleTypes(['airport', 'food', 'point_of_interest'], '成田国際空港')).toBe('AIRPLANE');
    expect(inferBadgeFromGoogleTypes(['bus_station', 'transit_station'], 'バスタ新宿')).toBe('BUS');
    expect(inferBadgeFromGoogleTypes(['ferry_terminal'], '竹芝客船ターミナル')).toBe('FERRY');
    expect(inferBadgeFromGoogleTypes(['transit_station'], '成田国際空港')).toBe('AIRPLANE');
    expect(inferBadgeFromGoogleTypes(['point_of_interest'], '函館空港')).toBe('AIRPLANE');
    expect(inferBadgeFromGoogleTypes(['parking'])).toBe('DRIVE');
    expect(inferBadgeFromGoogleTypes(['museum'])).toBe('SPOT');
  });

  it('provides non-empty pale editorial map styles', () => {
    expect(SHIORI_PALE_MAP_STYLES.length).toBeGreaterThan(5);
    expect(SHIORI_PALE_MAP_STYLES.some((s) => s.featureType === 'water')).toBe(true);
  });

  it('computes haversine distance and formats distance pills', () => {
    const km = haversineDistanceKm(
      { lat: 35.4524, lng: 139.6429 }, // Akarenga
      { lat: 35.4519, lng: 139.6479 } // Osanbashi
    );
    expect(km).toBeGreaterThan(0.3);
    expect(km).toBeLessThan(0.7);
    expect(formatDistanceLabel(0.45)).toBe('450m');
    expect(formatDistanceLabel(2.34)).toBe('2.3km');
    expect(formatDistanceLabel(18.7)).toBe('19km');
    expect(formatDistanceLabel(undefined)).toBe('');
  });
});
