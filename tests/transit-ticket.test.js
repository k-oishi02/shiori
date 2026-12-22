import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCard, cleanTransit, isFixedTransitTicket, migrateTripToV2, renderTransitTicketHtml, resolveCarrierAppLink } from '../src/trip-v2-core.js';
import { validateTripInput } from '../src/draft-validation.js';
import { escapeHtml } from '../src/viewer-ui.js';

describe('Between-spot Transit Ticket (TRAIN / AIRPLANE / BUS / FERRY)', () => {
  it('preserves valid transit fields in cleanCard and migrateTripToV2 and strips invalid ones', () => {
    const trip = migrateTripToV2({
      tripId: 'hakodate-2026',
      title: '函館の旅',
      days: {
        day1: [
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
              gate: '14番ゲート',
              seat: '22A',
              bookingRef: 'XYZ789',
              note: '窓側席',
            },
          },
          {
            title: '函館駅',
            transit: {
              mode: 'BUS',
              serviceName: '函館空港シャトル',
              departureTime: '13:10',
              arrivalTime: '13:30',
            },
          },
          {
            title: '大沼公園',
            transit: {
              mode: 'TRAIN',
              carrier: 'JR北海道',
              serviceName: '北斗 13号',
              departureTime: '14:00',
              arrivalTime: '14:28',
              seat: '4号車 5D',
            },
          },
          {
            title: '竹芝桟橋',
            transit: {
              mode: 'FERRY',
              serviceName: 'さるびあ丸',
              departureTime: '18:10',
              arrivalTime: '19:45',
            },
          },
        ],
      },
    });

    assert.equal(trip.days.day1[0].transit?.mode, 'AIRPLANE');
    assert.equal(trip.days.day1[0].transit?.serviceName, 'JAL 587便');
    assert.equal(trip.days.day1[1].transit?.mode, 'BUS');
    assert.equal(trip.days.day1[2].transit?.mode, 'TRAIN');
    assert.equal(trip.days.day1[3].transit?.mode, 'FERRY');

    const invalidMode = cleanCard({ title: 'NG', transit: { mode: 'SUBMARINE', serviceName: 'X' } }, 'day1', 0);
    assert.equal(invalidMode.transit, undefined);

    const invalidTime = cleanTransit({ mode: 'TRAIN', departureTime: '99:00', arrivalTime: '10:30' });
    assert.deepEqual(invalidTime, { mode: 'TRAIN', arrivalTime: '10:30' });
  });

  it('validates card.transit in draft-validation.js', () => {
    const baseTrip = {
      schemaVersion: 2,
      tripId: 'transit-check',
      title: '便検証テスト',
      days: {
        day1: [
          {
            cardId: 'day1-01-valid',
            title: '東京駅',
            transit: {
              mode: 'TRAIN',
              carrier: 'JR東海',
              serviceName: 'のぞみ 15号',
              departureTime: '08:00',
              arrivalTime: '10:15',
            },
          },
        ],
      },
    };
    const okErrors = validateTripInput(baseTrip);
    assert.equal(okErrors.length, 0);

    const badTrip = structuredClone(baseTrip);
    badTrip.days.day1[0].transit.mode = 'HELICOPTER';
    badTrip.days.day1[0].transit.departureTime = '25:00';
    const badErrors = validateTripInput(badTrip);
    assert.ok(badErrors.some((e) => e.includes('transit.mode')));
    assert.ok(badErrors.some((e) => e.includes('departureTime')));
  });

  it('renders legacy .v2-travel-hint when transit is absent and XSS-safe ticket markup when present', () => {
    const legacy = renderTransitTicketHtml({ title: 'Spot' }, 1, 20, '09:40までに出発', '首都高経由', escapeHtml);
    assert.match(legacy, /class="v2-travel-hint"/);
    assert.doesNotMatch(legacy, /v2-transit-ticket/);
    assert.match(legacy, /移動 約20分/);
    assert.match(legacy, /経由: 首都高経由/);

    const emptyFirst = renderTransitTicketHtml({ title: 'Start' }, 0, 10, '', '', escapeHtml);
    assert.equal(emptyFirst, '');

    const ticket = renderTransitTicketHtml(
      {
        title: '函館空港',
        transit: {
          mode: 'AIRPLANE',
          carrier: 'JAL',
          serviceName: '<script>alert(1)</script>587便',
          departure: '羽田空港',
          arrival: '函館空港',
          departureTime: '11:30',
          arrivalTime: '12:50',
          gate: '14番',
          seat: '22A',
          bookingRef: 'ABC123',
          note: '早め集合',
        },
      },
      1,
      80,
      '11:00までに出発',
      '',
      escapeHtml
    );

    assert.match(ticket, /class="v2-travel-hint v2-transit-ticket"/);
    assert.match(ticket, /data-transit-mode="AIRPLANE"/);
    assert.match(ticket, /11:30/);
    assert.match(ticket, /12:50/);
    assert.match(ticket, /14番/);
    assert.match(ticket, /22A/);
    assert.match(ticket, /ABC123/);
    assert.match(ticket, /早め集合/);
    assert.doesNotMatch(ticket, /<script>/);
    assert.match(ticket, /&lt;script&gt;alert\(1\)&lt;\/script&gt;587便/);
  });

  it('validates and renders 3-state booking status pills on reservations and transit tickets', () => {
    const trip = migrateTripToV2({
      tripId: 'booking-status-trip',
      title: '予約ステータス検証',
      days: {
        day1: [
          {
            cardId: 'day1-01-status',
            title: '函館空港',
            reservation: { status: 'required', note: '手配中' },
            transit: { mode: 'AIRPLANE', serviceName: 'JL587', bookingStatus: 'required' },
          },
        ],
      },
    });
    assert.equal(trip.days.day1[0].reservation?.status, 'required');
    assert.equal(trip.days.day1[0].transit?.bookingStatus, 'required');
    assert.equal(validateTripInput(trip).length, 0);

    const bad = structuredClone(trip);
    bad.days.day1[0].reservation.status = 'unknown';
    bad.days.day1[0].transit.bookingStatus = 'pending';
    const badErrors = validateTripInput(bad);
    assert.ok(badErrors.some((e) => e.includes('reservation.status')));
    assert.ok(badErrors.some((e) => e.includes('transit.bookingStatus')));

    const reqHtml = renderTransitTicketHtml(
      { transit: { mode: 'AIRPLANE', serviceName: 'JL587', bookingStatus: 'required' } },
      1,
      80,
      '',
      '',
      escapeHtml
    );
    assert.match(reqHtml, /v2-booking-pill is-required/);
    assert.match(reqHtml, /要予約/);

    const bookedHtml = renderTransitTicketHtml(
      {
        transit: {
          mode: 'AIRPLANE',
          serviceName: 'GK101',
          gate: '第3ターミナル（LCC）',
          arrivalGate: '国内線旅客ターミナル',
          bookingRef: 'EX-1234',
        },
      },
      1,
      85,
      '',
      '',
      escapeHtml
    );
    assert.match(bookedHtml, /v2-booking-pill is-booked/);
    assert.match(bookedHtml, /予約済/);
    assert.match(bookedHtml, /出発ターミナル/);
    assert.match(bookedHtml, /第3ターミナル（LCC）/);
    assert.match(bookedHtml, /到着ターミナル/);
    assert.match(bookedHtml, /国内線旅客ターミナル/);
  });

  it('validates bookingUrl, resolves carrier apps, and renders copy/app launcher actions', () => {
    const cleanOk = cleanTransit({ mode: 'AIRPLANE', bookingUrl: 'https://www.ana.co.jp/manage' });
    assert.equal(cleanOk?.bookingUrl, 'https://www.ana.co.jp/manage');
    assert.equal(cleanTransit({ mode: 'AIRPLANE', bookingUrl: 'javascript:alert(1)' })?.bookingUrl, undefined);

    const badTrip = {
      schemaVersion: 2,
      tripId: 'url-check',
      title: 'URL検証',
      days: { day1: [{ cardId: 'day1-01-url', title: 'A', transit: { mode: 'AIRPLANE', bookingUrl: 'http://bad.example' } }] },
    };
    assert.ok(validateTripInput(badTrip).some((e) => e.includes('便予約URL')));

    assert.equal(resolveCarrierAppLink({ carrier: 'ANA', serviceName: 'NH55' })?.id, 'ana');
    assert.equal(resolveCarrierAppLink({ carrier: 'JAL', serviceName: 'JL587' })?.id, 'jal');
    assert.equal(resolveCarrierAppLink({ serviceName: 'のぞみ15号' })?.id, 'smartex');

    const html = renderTransitTicketHtml(
      {
        transit: {
          mode: 'AIRPLANE',
          carrier: 'ANA',
          serviceName: 'NH55',
          bookingRef: 'AB12CD',
          bookingUrl: 'https://www.ana.co.jp/jp/ja/',
        },
      },
      1,
      80,
      '',
      '',
      escapeHtml
    );
    assert.match(html, /v2-transit-actions/);
    assert.match(html, /data-copy-text="AB12CD"/);
    assert.match(html, /番号コピー/);
    assert.match(html, /チケット・予約確認/);
    assert.match(html, /ANAアプリ/);
  });

  it('renders unbooked everyday transit as a compact 1-line bar (mode, duration, gate, via) and reserves tickets for fixed bookings', () => {
    const everydayBus = {
      mode: 'BUS',
      carrier: '函館帝産バス',
      serviceName: '空港シャトルバス',
      departure: '函館空港',
      arrival: '五稜郭タワー',
      gate: '3番のりば',
      note: '約500円 / 直通 / 経由: 五稜郭',
      bookingStatus: 'none',
    };
    assert.equal(isFixedTransitTicket(everydayBus), false);
    const busHtml = renderTransitTicketHtml({ transit: everydayBus }, 1, 25, '09:55までに出発', '', escapeHtml);
    assert.match(busHtml, /class="v2-travel-hint v2-transit-slim"/);
    assert.doesNotMatch(busHtml, /v2-transit-ticket/);
    assert.doesNotMatch(busHtml, /v2-transit-route/);
    assert.match(busHtml, /バス/);
    assert.match(busHtml, /約25分/);
    assert.match(busHtml, /3番のりば/);
    assert.match(busHtml, /経由: 五稜郭/);
    assert.doesNotMatch(busHtml, /空港シャトルバス/);
    assert.doesNotMatch(busHtml, /約500円/);
    assert.doesNotMatch(busHtml, /までに出発/);

    const driveHtml = renderTransitTicketHtml({ transit: { mode: 'DRIVE' } }, 2, 19, '11:31までに出発', '', escapeHtml);
    assert.match(driveHtml, /v2-transit-slim/);
    assert.match(driveHtml, /data-transit-mode="DRIVE"/);
    assert.match(driveHtml, /車/);
    assert.match(driveHtml, /約19分/);
    assert.doesNotMatch(driveHtml, /までに出発/);

    const walkHtml = renderTransitTicketHtml({ transit: { mode: 'WALK' } }, 3, 12, '13:05までに出発', '', escapeHtml);
    assert.match(walkHtml, /v2-transit-slim/);
    assert.match(walkHtml, /data-transit-mode="WALK"/);
    assert.match(walkHtml, /徒歩/);
    assert.match(walkHtml, /約12分/);

    const bookedBus = { ...everydayBus, bookingStatus: 'booked', departureTime: '10:00', arrivalTime: '10:25' };
    assert.equal(isFixedTransitTicket(bookedBus), true);
    const bookedHtml = renderTransitTicketHtml({ transit: bookedBus }, 1, 25, '09:55までに出発', '', escapeHtml);
    assert.match(bookedHtml, /v2-transit-ticket/);
    assert.doesNotMatch(bookedHtml, /v2-transit-slim/);
    assert.match(bookedHtml, /予約済/);
    assert.match(bookedHtml, /10:00/);
    assert.doesNotMatch(bookedHtml, /までに出発/);
  });
});
