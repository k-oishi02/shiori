import { describe, expect, it } from 'vitest';
import { suggestAirportTerminals } from '../airportTerminals';

describe('suggestAirportTerminals', () => {
  it('resolves Narita terminals by airline and flight code', () => {
    expect(
      suggestAirportTerminals({ departure: '成田国際空港', arrival: '函館空港', carrier: 'JAL' })
    ).toEqual({
      departureTerminal: '第2ターミナル',
      arrivalTerminal: '国内線旅客ターミナル（1F受付・2F保安検査）',
      matchedAirline: 'JAL',
    });

    expect(
      suggestAirportTerminals({ departure: 'NRT', arrival: 'CTS', serviceName: 'NH2153' })
    ).toMatchObject({
      departureTerminal: '第1ターミナル',
      arrivalTerminal: '国内線ターミナル（南側）',
      matchedAirline: 'ANA',
    });

    const jetstar = suggestAirportTerminals({
      departure: '成田国際空港',
      arrival: '新千歳空港',
      serviceName: 'GK101',
    });
    expect(jetstar?.departureTerminal).toBe('第3ターミナル（LCC）');
    expect(jetstar?.arrivalTerminal).toBe('国内線ターミナル（北側）');
    expect(jetstar?.note).toContain('第3ターミナル');
    expect(jetstar?.matchedAirline).toBe('JETSTAR');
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
});
