import { describe, expect, it } from 'vitest';
import {
  buildFlightLookupUrl,
  resolveCarrierAppLink,
  suggestAirportTerminals,
} from '../airportTerminals';

describe('suggestAirportTerminals', () => {
  it('resolves Narita terminals, carrier label, and check-in tips by airline and flight code', () => {
    const jal = suggestAirportTerminals({
      departure: '成田国際空港',
      arrival: '函館空港',
      serviceName: 'JL587',
    });
    expect(jal).toMatchObject({
      departureTerminal: '第2ターミナル',
      departureLabel: '成田国際空港 (NRT)',
      arrivalTerminal: '国内線旅客ターミナル（1F受付・2F保安検査）',
      arrivalLabel: '函館空港 (HKD)',
      carrierLabel: 'JAL',
      matchedAirline: 'JAL',
    });
    expect(jal?.note).toContain('20分前');

    expect(
      suggestAirportTerminals({ departure: 'NRT', arrival: 'CTS', serviceName: 'NH2153' })
    ).toMatchObject({
      departureTerminal: '第1ターミナル',
      arrivalTerminal: '国内線ターミナル（南側）',
      carrierLabel: 'ANA',
      matchedAirline: 'ANA',
    });

    const jetstar = suggestAirportTerminals({
      departure: '成田国際空港',
      arrival: '新千歳空港',
      serviceName: 'GK101',
    });
    expect(jetstar?.departureTerminal).toBe('第3ターミナル（LCC）');
    expect(jetstar?.arrivalTerminal).toBe('国内線ターミナル（北側）');
    expect(jetstar?.carrierLabel).toBe('Jetstar');
    expect(jetstar?.note).toContain('第3ターミナル');
    expect(jetstar?.note).toContain('30分前');
    expect(jetstar?.matchedAirline).toBe('JETSTAR');
  });

  it('builds a safe Google flight lookup URL', () => {
    expect(buildFlightLookupUrl('JL587', 'JAL')).toContain('https://www.google.com/search?q=');
    expect(buildFlightLookupUrl('JL587', 'JAL')).toContain('JL587');
    expect(buildFlightLookupUrl('', '')).toBe('');
  });

  it('resolves Haneda, Kansai, and Itami terminals accurately', () => {
    expect(
      suggestAirportTerminals({ departure: '羽田空港', arrival: '伊丹空港', carrier: 'JAL' })
    ).toMatchObject({
      departureTerminal: '第1ターミナル',
      arrivalTerminal: '北ターミナル',
    });

    expect(
      suggestAirportTerminals({ departure: '羽田空港', arrival: '伊丹空港', carrier: 'AIRDO' })
    ).toMatchObject({
      departureTerminal: '第2ターミナル',
    });

    const kixPeach = suggestAirportTerminals({
      departure: '関西国際空港',
      arrival: '那覇空港',
      carrier: 'Peach',
    });
    expect(kixPeach?.departureTerminal).toBe('第2ターミナル（LCC）');
    expect(kixPeach?.arrivalTerminal).toBe('国内線旅客ターミナル');
    expect(kixPeach?.note).toContain('エアロプラザ');
  });

  it('returns null when neither endpoint is a known airport', () => {
    expect(
      suggestAirportTerminals({ departure: '東京駅', arrival: '横浜駅', carrier: 'JR東海' })
    ).toBeNull();
  });

  it('resolves official airline, rail, and ferry app/web links accurately', () => {
    const ana = resolveCarrierAppLink({ mode: 'AIRPLANE', serviceName: 'NH55' });
    expect(ana?.id).toBe('ana');
    expect(ana?.label).toBe('ANAアプリ');
    expect(ana?.iosUrl).toBe('anaapp://');
    expect(ana?.androidIntent).toContain('jp.co.ana.android.travel');
    expect(ana?.webUrl).toBe('https://www.ana.co.jp/');

    expect(resolveCarrierAppLink({ mode: 'AIRPLANE', carrier: 'JAL' })?.id).toBe('jal');
    expect(resolveCarrierAppLink({ mode: 'AIRPLANE', serviceName: 'GK101' })?.id).toBe('jetstar');
    expect(resolveCarrierAppLink({ mode: 'AIRPLANE', carrier: 'Peach' })?.id).toBe('peach');
    expect(resolveCarrierAppLink({ mode: 'TRAIN', serviceName: 'のぞみ15号' })?.id).toBe('smartex');
    expect(resolveCarrierAppLink({ mode: 'TRAIN', serviceName: '北斗13号' })?.id).toBe('ekinet');
    expect(resolveCarrierAppLink({ mode: 'FERRY', serviceName: 'さるびあ丸' })?.id).toBe('tokaikisen');
    expect(resolveCarrierAppLink({ mode: 'WALK', serviceName: '海沿い遊歩道' })).toBeNull();
  });

  it('does not false-match Jetstar for non-flight GK words like GKA or GK-line', () => {
    const gka = suggestAirportTerminals({
      departure: '成田国際空港',
      arrival: '新千歳空港',
      serviceName: 'GKA',
    });
    expect(gka?.matchedAirline).toBeUndefined();
    const gkLine = suggestAirportTerminals({
      departure: '成田国際空港',
      arrival: '新千歳空港',
      serviceName: 'GK-line',
    });
    expect(gkLine?.matchedAirline).toBeUndefined();
    expect(
      suggestAirportTerminals({
        departure: '成田国際空港',
        arrival: '新千歳空港',
        serviceName: 'GK123',
      })?.matchedAirline
    ).toBe('JETSTAR');
  });
});
