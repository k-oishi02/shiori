import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseSmartCardInput,
  parseSmartReceiptInput,
  extractCardWithGemini,
  extractReceiptWithGemini,
} from '../src/admin-transfer.js';
import { setJourneyPhoto, buildJourneyRecap } from '../src/journey-v4.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/';

describe('Zero-Entry Smart Assist & Photo-Enhanced Dynamic RECAP', () => {
  it('parseSmartCardInput extracts title, time, badge, URLs, reservation details, address, and clamped desc', () => {
    const sample = [
      '【ご予約確定】横浜ベイビュー レストラン',
      '18:30〜20:00 ディナーコースをご予約いただきました。窓際の席をご用意しておりますので当日はお早めにお越しくださいませ。',
      '予約番号: AB12-3456',
      '予約名義: 大石様',
      '電話: 045-123-4567',
      'キャンセルは前日17:00まで無料',
      '住所: 横浜市中区海岸通1-1',
      '当日は18:15に3F受付へ集合してください。',
      'https://maps.app.goo.gl/AbCdEf123',
      'https://tabelog.com/kanagawa/A1401/A140104/14000001/',
      'https://example.com/menu',
    ].join('\n');

    const card = parseSmartCardInput(sample);
    assert.equal(card.title, '横浜ベイビュー レストラン');
    assert.equal(card.time, '18:30 - 20:00');
    assert.equal(card.badge, 'GOURMET');
    assert.equal(card.mapQuery, '横浜市中区海岸通1-1');
    assert.equal(card.mapUrl, 'https://maps.app.goo.gl/AbCdEf123');
    assert.equal(card.tabelog, 'https://tabelog.com/kanagawa/A1401/A140104/14000001/');
    assert.equal(card.official, 'https://example.com/menu');
    assert.equal(card.reservation.number, 'AB12-3456');
    assert.equal(card.reservation.name, '大石様');
    assert.equal(card.reservation.phone, '045-123-4567');
    assert.ok(card.reservation.deadline.includes('前日17:00まで無料'));
    assert.ok(card.reservation.note.includes('受付へ集合'));
    assert.ok(card.desc.length <= 75, `desc must be <= 75 chars (got ${card.desc.length})`);
  });

  it('parseSmartReceiptInput parses Japanese receipts and PayPay notifications accurately', () => {
    const receipt = [
      '2026/12/19 12:40',
      '店舗: 横浜ポルタ 洋食グリル',
      'オムライス 1,450',
      'ハンバーグ 1,900',
      'ドリンク 1,500',
      '合計 ¥4,850',
    ].join('\n');
    const r1 = parseSmartReceiptInput(receipt);
    assert.equal(r1.amount, 4850);
    assert.equal(r1.category, '食事');
    assert.equal(r1.note, '横浜ポルタ 洋食グリル');

    const paypay = 'PayPayで東海汽船 さるびあ丸に1,500円支払いました';
    const r2 = parseSmartReceiptInput(paypay);
    assert.equal(r2.amount, 1500);
    assert.equal(r2.category, '交通');

    const shop = 'ポケモンセンターヨコハマ\nお買上合計 6,280円';
    const r3 = parseSmartReceiptInput(shop);
    assert.equal(r3.amount, 6280);
    assert.equal(r3.category, '買い物');
    assert.equal(r3.note, 'ポケモンセンターヨコハマ');

    const event = '文具女子博2026 入場チケット ¥1,290';
    const r4 = parseSmartReceiptInput(event);
    assert.equal(r4.amount, 1290);
    assert.equal(r4.category, '観光');
  });

  it('extractCardWithGemini and extractReceiptWithGemini use local fallback without key, send key via header, and recover from errors', async () => {
    let fetchCalls = 0;
    const noKeyCard = await extractCardWithGemini('伊東屋 横浜元町\n14:00 - 15:00', {
      apiKey: '',
      fetchImpl: async () => { fetchCalls++; throw new Error('Must not call fetch without key'); },
    });
    assert.equal(noKeyCard.source, 'local');
    assert.equal(noKeyCard.data.title, '伊東屋 横浜元町');
    assert.equal(fetchCalls, 0);

    const noKeyReceipt = await extractReceiptWithGemini({
      rawText: '合計 ¥2,400 カフェ',
      apiKey: '',
      fetchImpl: async () => { fetchCalls++; throw new Error('Must not call fetch without key'); },
    });
    assert.equal(noKeyReceipt.source, 'local');
    assert.equal(noKeyReceipt.data.amount, 2400);
    assert.equal(fetchCalls, 0);

    // With API key: header auth only (NOT query param)
    let capturedUrl = '';
    let capturedHeaders = null;
    const aiCard = await extractCardWithGemini('テスト', {
      apiKey: 'TEST_BYOK_KEY',
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return {
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    title: '横浜ハンマーヘッド',
                    time: '15:00 - 15:40',
                    badge: 'CAFE',
                    desc: 'クルミッ子ファクトリーで海を見ながらひと休み',
                    official: 'https://www.hammerhead.co.jp/',
                  }),
                }],
              },
            }],
          }),
        };
      },
    });
    assert.equal(aiCard.source, 'gemini');
    assert.equal(aiCard.data.title, '横浜ハンマーヘッド');
    assert.equal(aiCard.data.badge, 'CAFE');
    assert.ok(!capturedUrl.includes('TEST_BYOK_KEY'), 'API key must NEVER appear in URL');
    assert.equal(capturedHeaders['x-goog-api-key'], 'TEST_BYOK_KEY');

    // Error fallback (HTTP 500)
    const fallbackReceipt = await extractReceiptWithGemini({
      rawText: 'カフェラテ 合計 ¥680',
      apiKey: 'TEST_BYOK_KEY',
      fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    assert.equal(fallbackReceipt.source, 'local');
    assert.equal(fallbackReceipt.data.amount, 680);
    assert.equal(fallbackReceipt.data.category, '食事');
  });

  it('setJourneyPhoto validates photo URLs and buildJourneyRecap preserves legacy summary when no photos exist', () => {
    const valid = setJourneyPhoto({}, 'card-1', SAMPLE_JPEG);
    assert.equal(valid['card-1'].photo, SAMPLE_JPEG);

    // Reject unsafe or oversized payloads
    const badJs = setJourneyPhoto({}, 'card-1', 'javascript:alert(1)');
    assert.equal(badJs['card-1'], undefined);
    const badHttp = setJourneyPhoto({}, 'card-1', 'https://example.com/x.jpg');
    assert.equal(badHttp['card-1'], undefined);
    const huge = setJourneyPhoto({}, 'card-1', 'data:image/jpeg;base64,' + 'A'.repeat(200000));
    assert.equal(huge['card-1'], undefined);

    const trip = {
      tripId: '20261219',
      title: '横浜旅',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      days: { day1: [{ cardId: 'card-1', title: '赤レンガ倉庫', time: '16:00 - 17:00', desc: 'イルミ鑑賞' }] },
    };
    const noPhotoRecap = buildJourneyRecap(trip, { records: { 'card-1': { status: 'done', note: 'きれい！' } } });
    assert.equal(noPhotoRecap.summary, '旅行前の計画を残しながら、実際に訪れた1件と予定変更0件を記録しました。');
    assert.equal(noPhotoRecap.days[0].events[0].photo, undefined);

    const withPhotoRecap = buildJourneyRecap(trip, {
      records: { 'card-1': { status: 'done', note: 'きれい！', photo: SAMPLE_JPEG } },
    });
    assert.equal(withPhotoRecap.summary, '旅行前の計画を残しながら、実際に訪れた1件・写真1枚と予定変更0件を記録しました。');
    assert.equal(withPhotoRecap.days[0].events[0].photo, SAMPLE_JPEG);
  });

  it('wires Smart Assist DOM controls without embedding any hardcoded Gemini API keys', () => {
    const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('id="card-smart-import"'));
    assert.ok(adminHtml.includes('id="card-smart-apply"'));

    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('id="expense-smart-details"'));
    assert.ok(indexHtml.includes('id="expense-smart-apply"'));

    for (const rel of ['src/admin-transfer.js', 'src/admin-ui.js', 'src/participant-v2.js']) {
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.doesNotMatch(code, /AIza[0-9A-Za-z_-]{20,}/, `${rel} must never contain a hardcoded Gemini API key`);
    }
  });
});
