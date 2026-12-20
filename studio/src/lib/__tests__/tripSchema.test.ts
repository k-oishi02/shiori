import { describe, expect, it } from 'vitest';
import {
  blankPlanning,
  buildAdminBackup,
  buildTripExport,
  cleanCard,
  cleanPlanning,
  createBlankTrip,
  migrateTripToV2,
  parseTripImport,
  shiftTimeRange,
  stripPlanningForPublication,
  validateTripDraft,
} from '../tripSchema';

describe('tripSchema', () => {
  it('migrates legacy trip objects into schema v2 cleanly', () => {
    const trip = migrateTripToV2(
      {
        tripId: 'yokohama-2026',
        title: '横浜さんぽ',
        theme: { mode: 'auto', accent: '#0284c7', atmosphere: 'ocean', coverImage: 'drop-me.jpg' },
        features: { nowMode: true, offline: true },
        days: {
          day1: [{ time: '10:00 - 11:30', title: '赤レンガ倉庫', map: 'https://maps.google.com/?q=35.4526,139.6428' }],
        },
      },
      'fallback'
    );
    expect(trip.schemaVersion).toBe(2);
    expect(trip.theme.atmosphere).toBe('ocean');
    expect(trip.theme.coverImage).toBeUndefined();
    expect(trip.features.offline).toBeUndefined();
    expect(trip.days.day1[0].cardId).toMatch(/^day1-01-/);
    expect(trip.days.day1[0].mapUrl).toBe('https://maps.google.com/?q=35.4526,139.6428');
  });

  it('cleans cards and rejects unsafe javascript urls', () => {
    const card = cleanCard(
      {
        title: 'テスト',
        official: 'javascript:alert(1)',
        tabelog: 'https://tabelog.com/kanagawa/test',
        notifyBeforeMinutes: [10, 60, 10],
      },
      'day1',
      0
    );
    expect(card.official).toBeUndefined();
    expect(card.tabelog).toBe('https://tabelog.com/kanagawa/test');
    expect(card.notifyBeforeMinutes).toEqual([60, 10]);
  });

  it('shifts time ranges forward and backward by 15 minutes', () => {
    expect(shiftTimeRange('10:00 - 11:30', 15)).toBe('10:15 - 11:45');
    expect(shiftTimeRange('10:00 - 11:30', -15)).toBe('09:45 - 11:15');
    expect(shiftTimeRange('00:05 - 00:35', -15)).toBe('00:00 - 00:30');
    expect(shiftTimeRange('14:00', 30)).toBe('14:30 - 15:30');
  });

  it('strips planning fields before publication and round-trips admin backups', () => {
    const trip = createBlankTrip({
      title: 'テスト旅行',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      atmosphere: 'autumn',
    });
    const dirty = { ...trip, planning: blankPlanning() };
    const pub = stripPlanningForPublication(dirty);
    expect((pub as unknown as Record<string, unknown>).planning).toBeUndefined();

    const planning = cleanPlanning({
      candidates: [{ title: 'カフェ候補', category: 'gourmet', priority: 'high', durationMinutes: 45 }],
      notes: 'メモ',
    });
    const backup = buildAdminBackup(trip, planning);
    const parsed = parseTripImport(JSON.stringify(backup));
    expect(parsed.kind).toBe('admin-backup');
    expect(parsed.trip.tripId).toBe(trip.tripId);
    expect(parsed.planning?.candidates[0].title).toBe('カフェ候補');
    expect(buildTripExport(trip).days.day2).toEqual([]);
  });

  it('validates duplicate cardId and invalid tripId', () => {
    const trip = createBlankTrip({
      title: '検証旅',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      atmosphere: 'classic',
    });
    trip.tripId = 'A!';
    trip.days.day1 = [
      { cardId: 'dup-card-1', title: 'A' },
      { cardId: 'dup-card-1', title: 'B', official: 'http://insecure.example.com' },
    ];
    const errors = validateTripDraft(trip, blankPlanning());
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});
