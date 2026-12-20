import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearGoogleMapsApiKey,
  getStoredGoogleMapsApiKey,
  inferBadgeFromGoogleTypes,
  saveGoogleMapsApiKey,
  SHIORI_PALE_MAP_STYLES,
} from '../googleMaps';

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

  it('infers SHIORI badges accurately from Google Place types', () => {
    expect(inferBadgeFromGoogleTypes(['cafe', 'food'])).toBe('CAFE');
    expect(inferBadgeFromGoogleTypes(['restaurant', 'point_of_interest'])).toBe('GOURMET');
    expect(inferBadgeFromGoogleTypes(['hotel', 'lodging'])).toBe('HOTEL');
    expect(inferBadgeFromGoogleTypes(['train_station', 'transit_station'])).toBe('TRAIN');
    expect(inferBadgeFromGoogleTypes(['parking'])).toBe('DRIVE');
    expect(inferBadgeFromGoogleTypes(['museum'])).toBe('SPOT');
  });

  it('provides non-empty pale editorial map styles', () => {
    expect(SHIORI_PALE_MAP_STYLES.length).toBeGreaterThan(5);
    expect(SHIORI_PALE_MAP_STYLES.some((s) => s.featureType === 'water')).toBe(true);
  });
});
