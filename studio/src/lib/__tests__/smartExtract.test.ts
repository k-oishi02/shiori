import { describe, expect, it } from 'vitest';
import { applySmartExtractToCard, parseSmartCardInput } from '../smartExtract';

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
});
