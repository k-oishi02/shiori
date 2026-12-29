import { describe, expect, it } from 'vitest';
import { applySmartExtractToCard, parseSmartCardInput, parseTransitPasteText } from '../smartExtract';

describe('smartExtract', () => {
  it('extracts title, time, reservation info, and links from Japanese booking text', () => {
    const input = `【ランチ予約】洋食グリル 赤レンガ亭
12:30 - 14:00
予約番号：AB-123456
予約名義：山田太郎
電話：045-123-4567
キャンセル料は前日から50%
https://tabelog.com/kanagawa/A1401/A140104/14000001/
https://www.google.com/maps/search/?api=1&query=35.4526,139.6428
集合は10分前に店頭受付へ`;

    const res = parseSmartCardInput(input);
    expect(res.title).toBe('洋食グリル 赤レンガ亭');
    expect(res.time).toBe('12:30 - 14:00');
    expect(res.badge).toBe('GOURMET');
    expect(res.tabelog).toContain('tabelog.com');
    expect(res.mapUrl).toContain('google.com/maps');
    expect(res.reservation.number).toBe('AB-123456');
    expect(res.reservation.phone).toBe('045-123-4567');
    expect(res.reservation.name).toBe('山田太郎');

    const updated = applySmartExtractToCard({ cardId: 'card-01' }, res);
    expect(updated.title).toBe('洋食グリル 赤レンガ亭');
    expect(updated.reservation?.number).toBe('AB-123456');
  });

  it('parses flight and Shinkansen booking emails into CardTransit fields', () => {
    const flightText = `JALご予約確認
便名: JL587
成田国際空港 → 函館空港
11:30 - 12:50
座席: 22A
予約番号: JAL-9988
https://www.jal.co.jp/jp/ja/dom/`;
    const flight = parseTransitPasteText(flightText);
    expect(flight.mode).toBe('AIRPLANE');
    expect(flight.carrier).toBe('JAL');
    expect(flight.serviceName).toBe('JL587');
    expect(flight.departure).toBe('成田国際空港');
    expect(flight.arrival).toBe('函館空港');
    expect(flight.departureTime).toBe('11:30');
    expect(flight.arrivalTime).toBe('12:50');
    expect(flight.gate).toBe('第2ターミナル');
    expect(flight.arrivalGate).toContain('国内線旅客ターミナル');
    expect(flight.seat).toBe('22A');
    expect(flight.bookingRef).toBe('JAL-9988');
    expect(flight.bookingUrl).toBe('https://www.jal.co.jp/jp/ja/dom/');
    expect(flight.bookingStatus).toBe('booked');

    const trainText = `スマートEX予約
JR東海 のぞみ15号
東京駅 → 新大阪駅
08:00→10:27
16番線ホーム
7号車 12A
予約番号：EX-551122`;
    const train = parseTransitPasteText(trainText);
    expect(train.mode).toBe('TRAIN');
    expect(train.carrier).toBe('JR東海');
    expect(train.serviceName).toBe('のぞみ15号');
    expect(train.departure).toBe('東京駅');
    expect(train.arrival).toBe('新大阪駅');
    expect(train.departureTime).toBe('08:00');
    expect(train.arrivalTime).toBe('10:27');
    expect(train.gate).toBe('16番線ホーム');
    expect(train.seat).toBe('7号車 12A');
    expect(train.bookingRef).toBe('EX-551122');
    expect(train.bookingStatus).toBe('booked');
  });

  it('handles airport shuttle bus priority, Japanese floor labels, 発寒駅, and time-arrow lines', () => {
    const busText = `新千歳空港シャトルバス
発: 新千歳空港 1F到着ロビー 22番のりば
着: 発寒駅
10:15 → 11:25`;
    const bus = parseTransitPasteText(busText);
    expect(bus.mode).toBe('BUS');
    expect(bus.departure).toContain('新千歳空港');
    expect(bus.arrival).toBe('発寒駅');
    expect(bus.departureTime).toBe('10:15');
    expect(bus.arrivalTime).toBe('11:25');
    expect(bus.seat).toBeUndefined();
  });

  it('does not misparse 24:00 or 2026:05 as valid HH:MM times', () => {
    const res = parseSmartCardInput('営業時間メモ 24:00 閉館 / 管理番号 2026:05\nテストスポット');
    expect(res.time).toBe('');
    const transit = parseTransitPasteText('東京駅 → 新宿駅\n24:00 → 2026:05');
    expect(transit.departureTime).toBeUndefined();
    expect(transit.arrivalTime).toBeUndefined();
  });

  it('uses strict isGoogleMapsUrl matching for mapUrl extraction', () => {
    const res = parseSmartCardInput('テスト\nhttps://docs.google.com/maps/foo\nhttps://maps.app.goo.gl/');
    expect(res.mapUrl).toBe('');
    const ok = parseSmartCardInput('赤レンガ\nhttps://maps.app.goo.gl/AbCdEf123');
    expect(ok.mapUrl).toBe('https://maps.app.goo.gl/AbCdEf123');
  });

  it('ignores time-only 出発:/到着: labels and strips leading clocks from arrow pairs', () => {
    const labeled = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00\n到着: 11:35');
    expect(labeled.departure).toBe('羽田空港');
    expect(labeled.arrival).toBe('新千歳空港');
    expect(labeled.departureTime).toBe('10:00');
    expect(labeled.arrivalTime).toBe('11:35');

    const inlineTimes = parseTransitPasteText('ANA53\n10:00 羽田空港 → 11:35 新千歳空港');
    expect(inlineTimes.departure).toBe('羽田空港');
    expect(inlineTimes.arrival).toBe('新千歳空港');
    expect(inlineTimes.departureTime).toBe('10:00');
    expect(inlineTimes.arrivalTime).toBe('11:35');
  });
});
