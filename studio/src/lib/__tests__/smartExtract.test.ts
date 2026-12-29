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

    const attached = parseTransitPasteText('のぞみ15号\n東京10:00→新大阪12:30');
    expect(attached.departure).toBe('東京');
    expect(attached.arrival).toBe('新大阪');

    const attachedFlight = parseTransitPasteText('ANA53\n羽田空港10:00 → 新千歳空港11:35');
    expect(attachedFlight.departure).toBe('羽田空港');
    expect(attachedFlight.arrival).toBe('新千歳空港');

    const parenClocks = parseTransitPasteText('ANA53\n羽田空港(10:00) → 新千歳空港(11:35)');
    expect(parenClocks.departure).toBe('羽田空港');
    expect(parenClocks.arrival).toBe('新千歳空港');

    const depArrClocks = parseTransitPasteText('ANA53\n羽田空港発10:00 → 新千歳空港着11:35');
    expect(depArrClocks.departure).toBe('羽田空港');
    expect(depArrClocks.arrival).toBe('新千歳空港');

    const datedInline = parseTransitPasteText('ANA53\n12/19 10:00 羽田空港 → 12/19 11:35 新千歳空港');
    expect(datedInline.departure).toBe('羽田空港');
    expect(datedInline.arrival).toBe('新千歳空港');

    const isoInline = parseTransitPasteText('ANA53\n2026-12-19 10:00 羽田空港 → 2026-12-19 11:35 新千歳空港');
    expect(isoInline.departure).toBe('羽田空港');
    expect(isoInline.arrival).toBe('新千歳空港');

    const slashInline = parseTransitPasteText('ANA53\n2026/12/19 10:00 羽田空港 → 11:35 新千歳空港');
    expect(slashInline.departure).toBe('羽田空港');
    expect(slashInline.arrival).toBe('新千歳空港');

    const sameLineLabels = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00  到着: 11:35');
    expect(sameLineLabels.departure).toBe('羽田空港');
    expect(sameLineLabels.arrival).toBe('新千歳空港');

    const oneLineAll = parseTransitPasteText('ANA53 羽田空港 → 新千歳空港 出発: 10:00 到着: 11:35');
    expect(oneLineAll.departure).toBe('羽田空港');
    expect(oneLineAll.arrival).toBe('新千歳空港');

    const airportCodes = parseTransitPasteText('ANA53 羽田(HND) → 新千歳(CTS)\n出発: 2026/12/19(土) 10:00\n到着: 2026/12/19(土) 11:35');
    expect(airportCodes.departure).toBe('羽田(HND)');
    expect(airportCodes.arrival).toBe('新千歳(CTS)');

    const trailingRange = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00〜');
    expect(trailingRange.departure).toBe('羽田空港');
    expect(trailingRange.arrival).toBe('新千歳空港');

    // Round 4 regression coverage: trailing clock+suffix, dummy arrow lines, long parens, prefixes, dates
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 10:00〜11:35\n到着: 新千歳空港 11:35').departure).toBe('羽田空港');
    expect(parseTransitPasteText('出発: 羽田空港 10:00 (JST)\n到着: 新千歳空港 11:35 (確定)')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 10:00 第2ターミナル\n到着: 新千歳空港 11:35 到着ロビー')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n10:00 (予定) → 11:35 (予定)\n羽田空港 → 新千歳空港')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n12/19 10:00 → 12/19 11:35\n羽田空港 → 新千歳空港')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n羽田空港(国内線第2旅客ターミナルビル) → 新千歳空港')).toMatchObject({
      departure: '羽田空港(国内線第2旅客ターミナルビル)',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('7G12 羽田空港 → 北九州空港').departure).toBe('羽田空港');
    expect(parseTransitPasteText('ana53 羽田空港 → 新千歳空港').departure).toBe('羽田空港');
    expect(parseTransitPasteText('あずさ5号 新宿 → 松本').departure).toBe('新宿');
    expect(parseTransitPasteText('ANA53\n12/19(土)10:00 羽田空港 → 12/19(土)11:35 新千歳空港')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 2026/12/19 (Sat) 10:00\n到着: 11:35(着)')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00から11:35').departure).toBe('羽田空港');
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 (2026/12/19 10:00)\n到着: 新千歳空港 (2026/12/19 11:35)')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('ANA53\n羽田空港(10:00)発 → 新千歳空港(11:35)着')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('出発: 羽田空港 10:00 12/19\n到着: 新千歳空港').departure).toBe('羽田空港');
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 10：00\n到着: 新千歳空港 11：35')).toMatchObject({
      departureTime: '10:00',
      arrivalTime: '11:35',
    });
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 2026/12/19 10:00\n到着: 新千歳空港 2026/12/19 11:35')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
      departureTime: '10:00',
      arrivalTime: '11:35',
    });
    expect(parseTransitPasteText('ANA53\n出発: 羽田空港 12/19(土)10:00\n到着: 新千歳空港 12/19(土)11:35')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
    });
    expect(parseTransitPasteText('SQ12 羽田空港 → シンガポール').departure).toBe('羽田空港');
    expect(parseTransitPasteText('UA837 成田空港 → サンフランシスコ').departure).toBe('成田空港');
    expect(parseTransitPasteText('ANA53\n10:00頃 → 11:35頃\n羽田空港 → 新千歳空港')).toMatchObject({
      departure: '羽田空港',
      arrival: '新千歳空港',
      departureTime: '10:00',
      arrivalTime: '11:35',
    });

    const weekdayDate = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 2026/12/19(土) 10:00\n到着: 2026/12/19(土) 11:35');
    expect(weekdayDate.departure).toBe('羽田空港');
    expect(weekdayDate.arrival).toBe('新千歳空港');

    const kanjiDate = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 2026年12月19日 10:00\n到着: 2026年12月19日 11:35');
    expect(kanjiDate.departure).toBe('羽田空港');
    expect(kanjiDate.arrival).toBe('新千歳空港');

    const shortDate = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 12/19 10:00\n到着: 12/19 11:35');
    expect(shortDate.departure).toBe('羽田空港');
    expect(shortDate.arrival).toBe('新千歳空港');

    const planned = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00 (予定)\n到着: 11:35 (予定)');
    expect(planned.departure).toBe('羽田空港');
    expect(planned.arrival).toBe('新千歳空港');

    const range = parseTransitPasteText('ANA53\n羽田空港 → 新千歳空港\n出発: 10:00〜11:35');
    expect(range.departure).toBe('羽田空港');
    expect(range.arrival).toBe('新千歳空港');

    const fullwidthColon = parseTransitPasteText('ANA53\n出発: 羽田空港 10：00\n到着: 新千歳空港 11：35');
    expect(fullwidthColon.departure).toBe('羽田空港');
    expect(fullwidthColon.arrival).toBe('新千歳空港');
  });
});
