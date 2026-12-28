import { describe, expect, it } from 'vitest';
import {
  blankPlanning,
  buildAdminBackup,
  buildTripExport,
  cleanCandidate,
  cleanCard,
  cleanPlanning,
  cleanTransit,
  computeTransitDurationMinutes,
  createBlankCard,
  createBlankTrip,
  detectCardHubMode,
  inferHubTransit,
  migrateTripToV2,
  parseTripImport,
  resolveReservationStatus,
  resolveTransitBookingStatus,
  shiftTimeRange,
  shiftTimeRangeToStart,
  stripPlanningForPublication,
  suggestContextualTransit,
  suggestNextCardTime,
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

  it('cleans valid transit tickets across TRAIN, AIRPLANE, BUS, FERRY and drops invalid entries', () => {
    const flight = cleanCard(
      {
        title: '函館空港',
        transit: {
          mode: 'airplane',
          carrier: 'JAL',
          serviceName: 'JAL 587便',
          departure: '羽田空港 (HND)',
          arrival: '函館空港 (HKD)',
          departureTime: '11:30',
          arrivalTime: '12:50',
          gate: '第1ターミナル 14番',
          arrivalGate: '国内線ターミナル 1F到着',
          seat: '22A',
          bookingRef: 'ABC123',
          note: '保安検査は20分前まで',
        },
      },
      'day1',
      1
    );
    expect(flight.transit).toEqual({
      mode: 'AIRPLANE',
      carrier: 'JAL',
      serviceName: 'JAL 587便',
      departure: '羽田空港 (HND)',
      arrival: '函館空港 (HKD)',
      departureTime: '11:30',
      arrivalTime: '12:50',
      gate: '第1ターミナル 14番',
      arrivalGate: '国内線ターミナル 1F到着',
      seat: '22A',
      bookingRef: 'ABC123',
      note: '保安検査は20分前まで',
    });

    const ferry = cleanTransit({
      mode: 'FERRY',
      serviceName: 'さるびあ丸',
      departureTime: '18:10',
      arrivalTime: '19:45',
    });
    expect(ferry?.mode).toBe('FERRY');
    expect(cleanTransit({ mode: 'TRAIN', serviceName: 'a'.repeat(150) })?.serviceName?.length).toBe(100);
    expect(cleanTransit({ mode: 'ROCKET', serviceName: 'Space' })).toBeUndefined();
    expect(cleanTransit({ mode: 'BUS', departureTime: '25:99', arrivalTime: '10:00' })).toEqual({
      mode: 'BUS',
      arrivalTime: '10:00',
    });
    expect(
      cleanTransit({ mode: 'AIRPLANE', bookingUrl: 'https://www.ana.co.jp/booking' })?.bookingUrl
    ).toBe('https://www.ana.co.jp/booking');
    expect(
      cleanTransit({ mode: 'AIRPLANE', bookingUrl: 'javascript:alert(1)' })?.bookingUrl
    ).toBeUndefined();
    expect(
      cleanTransit({ mode: 'AIRPLANE', bookingUrl: 'http://insecure.example.com' })?.bookingUrl
    ).toBeUndefined();
  });

  it('computes transit durations including cross-midnight legs accurately', () => {
    expect(computeTransitDurationMinutes('11:30', '12:50')).toBe(80);
    expect(computeTransitDurationMinutes('23:30', '01:15')).toBe(105);
    expect(computeTransitDurationMinutes('10:00', '10:00')).toBeNull();
    expect(computeTransitDurationMinutes('invalid', '12:00')).toBeNull();
    expect(computeTransitDurationMinutes(undefined, '12:00')).toBeNull();
  });

  it('infers hub-to-hub transit tickets and disambiguates legacy airport badges', () => {
    const narita = { cardId: 'c1', title: '成田国際空港', badge: 'TRAIN' };
    const hakodate = { cardId: 'c2', title: '函館空港', badge: 'TRAIN' };
    expect(detectCardHubMode(narita)).toBe('AIRPLANE');
    expect(inferHubTransit(narita, hakodate)).toEqual({
      mode: 'AIRPLANE',
      departure: '成田国際空港',
      arrival: '函館空港',
      bookingStatus: 'required',
    });

    const tokyo = { cardId: 'c3', title: '東京駅', badge: 'TRAIN' };
    const osaka = { cardId: 'c4', title: '新大阪駅', badge: 'TRAIN' };
    expect(inferHubTransit(tokyo, osaka)).toEqual({
      mode: 'TRAIN',
      departure: '東京駅',
      arrival: '新大阪駅',
      bookingStatus: 'none',
    });

    const osanbashi = { cardId: 'c5', title: '横浜大さん橋', badge: 'FERRY' };
    const takeshiba = { cardId: 'c6', title: '竹芝客船ターミナル', badge: 'SPOT' };
    expect(inferHubTransit(osanbashi, takeshiba)).toEqual({
      mode: 'FERRY',
      departure: '横浜大さん橋',
      arrival: '竹芝客船ターミナル',
      bookingStatus: 'required',
    });

    const spotA = { cardId: 'c7', title: '横浜赤レンガ倉庫', badge: 'SPOT' };
    const spotB = { cardId: 'c8', title: 'カップヌードルミュージアム', badge: 'SPOT' };
    expect(inferHubTransit(spotA, spotB)).toBeUndefined();
    expect(suggestContextualTransit(hakodate, spotA)).toEqual({
      mode: 'BUS',
      departure: '函館空港',
      arrival: '横浜赤レンガ倉庫',
      bookingStatus: 'none',
    });
  });

  it('cascades default card times and shifts arrival times cleanly', () => {
    expect(suggestNextCardTime({ cardId: 'c1', time: '10:00 - 11:00' })).toBe('11:00 - 12:00');
    expect(suggestNextCardTime({ cardId: 'c1', time: '10:00 - 11:00' }, { travelMinutes: 30 })).toBe(
      '11:30 - 12:30'
    );
    expect(suggestNextCardTime(null, { dayDepartureTime: '08:30' })).toBe('08:30 - 09:30');
    expect(suggestNextCardTime(null)).toBe('10:00 - 11:00');
    expect(shiftTimeRangeToStart('10:00 - 11:30', '13:00')).toBe('13:00 - 14:30');
  });

  it('resolves 3-state booking status with auto-detection for booking numbers', () => {
    expect(resolveReservationStatus(undefined)).toBe('none');
    expect(resolveReservationStatus({ status: 'required' })).toBe('required');
    expect(resolveReservationStatus({ number: 'RES-001' })).toBe('booked');
    expect(resolveReservationStatus({ url: 'https://example.com/booking' })).toBe('booked');
    expect(resolveReservationStatus({ status: 'required', number: 'DRAFT' })).toBe('required');

    expect(resolveTransitBookingStatus({ mode: 'AIRPLANE' })).toBe('none');
    expect(resolveTransitBookingStatus({ mode: 'AIRPLANE', bookingStatus: 'required' })).toBe('required');
    expect(resolveTransitBookingStatus({ mode: 'AIRPLANE', bookingRef: 'JAL99' })).toBe('booked');

    const card = cleanCard({
      title: 'テストホテル',
      reservation: { status: 'required', note: '公式で予約' },
      transit: { mode: 'AIRPLANE', bookingStatus: 'booked', bookingRef: 'ABC123' },
    });
    expect(card.reservation?.status).toBe('required');
    expect(card.transit?.bookingStatus).toBe('booked');
  });

  it('generates a unique cardId when createBlankCard overrides include cardId: undefined', () => {
    const card = createBlankCard('day1', 0, { cardId: undefined, title: '複製スポット' });
    expect(card.cardId).toMatch(/^day1-01-/);
    expect(card.title).toBe('複製スポット');
  });

  it('preserves sourceSuggestion and placementUndo when cleaning candidates', () => {
    const cand = cleanCandidate({
      title: '提案カフェ',
      category: 'gourmet',
      priority: 'high',
      durationMinutes: 60,
      sourceSuggestion: { roomId: 'r1', suggestionId: 's1', adoptedAt: '2026-12-20T00:00:00Z' },
      placementUndo: {
        dayKey: 'day1',
        cardId: 'day1-01-x',
        cardSnapshot: { cardId: 'day1-01-x', title: '提案カフェ' },
        createdAt: '2026-12-20T00:00:00Z',
      },
    });
    expect(cand?.sourceSuggestion).toEqual({
      roomId: 'r1',
      suggestionId: 's1',
      adoptedAt: '2026-12-20T00:00:00Z',
    });
    expect(cand?.placementUndo?.cardId).toBe('day1-01-x');
  });

  it('flattens grouped participant checklist items during migrateTripToV2', () => {
    const trip = migrateTripToV2({
      tripId: 'grouped-chk',
      title: 'グループ持ち物テスト',
      checklist: [
        {
          category: '貴重品',
          items: [
            { text: 'パスポート', checked: true },
            { label: 'クレジットカード', done: false },
          ],
        },
      ],
      days: { day1: [] },
    });
    expect(trip.checklist.map((item) => ({ label: item.label, checked: item.checked }))).toEqual([
      { label: 'パスポート', checked: true },
      { label: 'クレジットカード', checked: false },
    ]);
  });

  it('rejects non-Google-Maps mapUrl and strips URLs passed into mapQuery', () => {
    const cleaned = cleanCard({
      title: '横浜赤レンガ倉庫',
      mapUrl: 'https://evil.example.com/phish',
      mapQuery: 'https://evil.example.com/redirect',
    });
    expect(cleaned.mapUrl).toBeUndefined();
    expect(cleaned.mapQuery).toBeUndefined();

    const trip = createBlankTrip({
      title: 'マップ検証旅',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      atmosphere: 'classic',
    });
    trip.days.day1 = [
      {
        cardId: 'card-map-bad-1',
        title: '不正URL',
        mapUrl: 'https://evil.example.com/not-maps',
        mapQuery: 'https://evil.example.com/query-url',
      },
    ];
    const errors = validateTripDraft(trip, blankPlanning());
    expect(errors.some((e) => e.includes('mapUrl') || e.includes('Googleマップ'))).toBe(true);
    expect(errors.some((e) => e.includes('mapQuery') || e.includes('地図検索'))).toBe(true);
  });
});
