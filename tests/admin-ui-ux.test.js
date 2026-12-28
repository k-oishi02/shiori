import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  switchEditorTab,
  buildEditorCardRow,
  syncCardDialogSections
} from '../src/admin-ui.js';
import {
  ATMOSPHERE_PRESETS,
  shiftCardTimeRange,
  applyQuickCardAction,
  buildLivePhonePreviewDom
} from '../src/admin-transfer.js';
import { filterTripEntries } from '../src/admin-view-overview.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminHtmlPath = path.resolve(__dirname, '..', 'admin.html');

function createMiniDom() {
  const byId = new Map();
  const allElements = [];

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.id = '';
      this.hidden = false;
      this.open = false;
      this.disabled = false;
      this.draggable = false;
      this.type = '';
      this.value = '';
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.listeners = new Map();
      this.classList = {
        toggle: (cls, force) => {
          const parts = new Set(this.className.split(/\s+/).filter(Boolean));
          const add = force === undefined ? !parts.has(cls) : Boolean(force);
          if (add) parts.add(cls); else parts.delete(cls);
          this.className = [...parts].join(' ');
        },
        contains: cls => this.className.split(/\s+/).filter(Boolean).includes(cls)
      };
      allElements.push(this);
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    click() {
      for (const fn of (this.listeners.get('click') || [])) fn({ preventDefault() {} });
    }
  }

  const doc = {
    createElement: tag => new FakeElement(tag),
    getElementById: id => byId.get(id) || null,
    querySelectorAll: selector => {
      if (selector === '[data-editor-tab]') return allElements.filter(el => 'editorTab' in el.dataset);
      if (selector === '[data-editor-section]') return allElements.filter(el => 'editorSection' in el.dataset);
      const m = selector.match(/\[data-card-section="([^"]+)"\]$/);
      if (m) return allElements.filter(el => el.tagName === 'DETAILS' && el.dataset.cardSection === m[1]);
      return [];
    },
    querySelector: selector => doc.querySelectorAll(selector)[0] || null
  };

  return { doc, byId, FakeElement };
}

describe('Admin Console Japanese UX & Progressive Disclosure Architecture', () => {
  it('admin.html uses clear Japanese 4-step navigation, progressive accordions, and removes cryptic English labels', () => {
    const html = fs.readFileSync(adminHtmlPath, 'utf8');

    for (const expected of [
      '①', '旅行一覧',
      '②', 'しおり編集・公開',
      '③', 'メンバーへ共有',
      '④', '管理者設定',
      '📂 JSONファイルを読み込む',
      '🚀 参加者へ公開',
      '📅 日程・タイムライン',
      '📍 候補スポット・相談',
      '⚙️ 基本情報・テーマ設定',
      'data-card-section="links"',
      'data-card-section="time"',
      'data-card-section="reservation"',
      'data-dist-unpublished-hint'
    ]) {
      assert.ok(html.includes(expected), `Expected admin.html to include "${expected}"`);
    }

    for (const legacyEnglish of [
      '>OVERVIEW<',
      '>DISTRIBUTE<',
      '>ISSUE ID<',
      '>DEVICE LIMIT<',
      '>COPY LINK<',
      '>COPY APP URL<',
      '>SAVE DRAFT<',
      '>JSON IMPORT<'
    ]) {
      assert.equal(html.includes(legacyEnglish), false, `Legacy cryptic English label ${legacyEnglish} should be replaced`);
    }
  });

  it('switchEditorTab toggles active tab state and shows only matching editor sections', () => {
    const { doc, byId } = createMiniDom();
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      const viewEditor = doc.createElement('section');
      viewEditor.id = 'view-editor';
      byId.set('view-editor', viewEditor);

      const tabItin = doc.createElement('button'); tabItin.setAttribute('data-editor-tab', 'itinerary');
      const tabCand = doc.createElement('button'); tabCand.setAttribute('data-editor-tab', 'candidates');
      const tabBase = doc.createElement('button'); tabBase.setAttribute('data-editor-tab', 'basics');

      const secItin = doc.createElement('section'); secItin.setAttribute('data-editor-section', 'itinerary');
      const secCand1 = doc.createElement('section'); secCand1.setAttribute('data-editor-section', 'candidates');
      const secCand2 = doc.createElement('section'); secCand2.setAttribute('data-editor-section', 'candidates');
      const secBase = doc.createElement('section'); secBase.setAttribute('data-editor-section', 'basics');

      switchEditorTab('candidates');
      assert.equal(secItin.hidden, true);
      assert.equal(secCand1.hidden, false);
      assert.equal(secCand2.hidden, false);
      assert.equal(secBase.hidden, true);
      assert.equal(tabCand.getAttribute('aria-selected'), 'true');
      assert.equal(tabItin.getAttribute('aria-selected'), 'false');

      switchEditorTab('itinerary');
      assert.equal(secItin.hidden, false);
      assert.equal(secCand1.hidden, true);
      assert.equal(secBase.hidden, true);
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('buildEditorCardRow renders rich metadata badges, description preview, and quick reorder buttons', () => {
    const { doc } = createMiniDom();
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      let movedPair = null;
      let edited = false;
      const row = buildEditorCardRow({
        card: {
          time: '09:30 - 11:00',
          badge: 'SPOT',
          title: '長瀞ラインくだり',
          desc: '渓谷と紅葉を和舟から楽しむ定番アクティビティ',
          travelMinutes: 25,
          timeLocked: true,
          mapQuery: '長瀞ラインくだり 本部',
          reservation: { number: 'R-1029' }
        },
        index: 0,
        total: 3,
        onEdit: () => { edited = true; },
        onReorder: (from, to) => { movedPair = [from, to]; }
      });

      const actions = row.children[2];
      assert.equal(actions.children.length, 2, 'First card omits up button and shows down + edit');
      const [downBtn, editBtn] = actions.children;
      downBtn.click();
      assert.deepEqual(movedPair, [0, 1]);
      editBtn.click();
      assert.equal(edited, true);
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('syncCardDialogSections collapses empty accordions and auto-opens populated sections', () => {
    const { doc } = createMiniDom();
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      const secLinks = doc.createElement('details'); secLinks.setAttribute('data-card-section', 'links');
      const secTime = doc.createElement('details'); secTime.setAttribute('data-card-section', 'time');
      const secRes = doc.createElement('details'); secRes.setAttribute('data-card-section', 'reservation');

      syncCardDialogSections(null);
      assert.equal(secLinks.open, false);
      assert.equal(secTime.open, false);
      assert.equal(secRes.open, false);

      syncCardDialogSections({
        tabelog: 'https://tabelog.com/saitama/...',
        travelMinutes: 0,
        reservation: { number: 'ABC-999' }
      });
      assert.equal(secLinks.open, true, 'Links section auto-opens when tabelog URL is set');
      assert.equal(secTime.open, false, 'Time section stays closed when all time fields are empty/0');
      assert.equal(secRes.open, true, 'Reservation section auto-opens when reservation number is set');
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('supports quick time shifts, lock toggling, and card duplication while protecting locked cards', () => {
    assert.equal(shiftCardTimeRange('10:00 - 11:30', 15), '10:15 - 11:45');
    assert.equal(shiftCardTimeRange('10:00 - 11:30', -15), '09:45 - 11:15');
    assert.equal(shiftCardTimeRange('00:05 - 00:30', -15), null, 'must reject negative start');
    assert.equal(shiftCardTimeRange('23:30 - 23:55', 15), null, 'must reject midnight overflow');
    assert.equal(shiftCardTimeRange('12:30', 15), '12:45');
    assert.equal(shiftCardTimeRange('時刻未定', 15), null);

    const trip = {
      days: {
        day1: [
          { cardId: 'c1', title: '横浜駅', time: '11:00 - 12:00', timeLocked: false },
          { cardId: 'c2', title: 'さるびあ丸', time: '18:10 - 19:45', timeLocked: true },
        ],
      },
    };
    const shifted = applyQuickCardAction(trip, 'day1', 0, 'shift+15');
    assert.equal(shifted.error, undefined);
    assert.equal(shifted.cards[0].time, '11:15 - 12:15');

    const blocked = applyQuickCardAction(trip, 'day1', 1, 'shift+15');
    assert.ok(blocked.error, 'locked card must refuse quick time shift');

    const locked = applyQuickCardAction(trip, 'day1', 0, 'toggle-lock');
    assert.equal(locked.cards[0].timeLocked, true);

    const dup = applyQuickCardAction(trip, 'day1', 0, 'duplicate');
    assert.equal(dup.cards.length, 3);
    assert.notEqual(dup.cards[1].cardId, 'c1');
    assert.ok(dup.cards[1].title.includes('コピー'));

    // Repeated duplication must keep cardId <= 80 chars
    let currentTrip = { days: { day1: [{ cardId: 'a'.repeat(70), title: '長ID', time: '10:00 - 11:00' }] } };
    for (let i = 0; i < 5; i++) {
      const r = applyQuickCardAction(currentTrip, 'day1', 0, 'duplicate');
      assert.equal(r.error, undefined);
      assert.ok(r.cards[1].cardId.length <= 80, `cardId exceeded 80 chars: ${r.cards[1].cardId.length}`);
      currentTrip = { days: { day1: [r.cards[1]] } };
    }
  });

  it('filters trip library entries by search query and publish/archive status', () => {
    const entries = [
      ['20261219', { trip: { title: '横浜クルーズ', subtitle: '文具女子博', archived: false } }],
      ['20261130', { trip: { title: 'MMC卒業ドライブ', subtitle: '宇都宮餃子', archived: false } }],
      ['shikoku2026', { trip: { title: '四国ドライブ', subtitle: '香川・愛媛', archived: true } }],
    ];
    const pub = new Set(['20261219']);

    assert.equal(filterTripEntries(entries, { status: 'all', publishedIds: pub }).length, 3);
    assert.deepEqual(filterTripEntries(entries, { status: 'published', publishedIds: pub }).map(e => e[0]), ['20261219']);
    assert.deepEqual(filterTripEntries(entries, { status: 'draft', publishedIds: pub }).map(e => e[0]), ['20261130']);
    assert.deepEqual(filterTripEntries(entries, { status: 'archived', publishedIds: pub }).map(e => e[0]), ['shikoku2026']);
    assert.deepEqual(filterTripEntries(entries, { query: '餃子', publishedIds: pub }).map(e => e[0]), ['20261130']);
    assert.deepEqual(filterTripEntries(entries, { query: '20261219', publishedIds: pub }).map(e => e[0]), ['20261219']);
  });

  it('renders live phone preview DOM and exposes 2-pane split + 5 atmosphere swatches in admin.html', () => {
    const { doc } = createMiniDom();
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      let clickedIndex = -1;
      const preview = buildLivePhonePreviewDom(
        {
          title: '横浜旅',
          startDate: '2026-12-19',
          endDate: '2026-12-19',
          theme: { atmosphere: 'ocean', accent: '#1976d2' },
          dayLabels: { day1: '12/19 横浜' },
          days: { day1: [{ cardId: 'c1', time: '10:00 - 11:00', badge: 'SPOT', title: '赤レンガ倉庫', desc: 'イルミ' }] },
        },
        'day1',
        { onSelectCard: idx => { clickedIndex = idx; } },
      );
      const screen = preview.children.find(c => c.className === 'live-phone-screen');
      assert.equal(screen.dataset.previewAtmosphere, 'ocean');
      const timeline = screen.children.find(c => c.className === 'live-phone-timeline');
      timeline.children[0].click();
      assert.equal(clickedIndex, 0);
    } finally {
      globalThis.document = prevDoc;
    }

    const html = fs.readFileSync(adminHtmlPath, 'utf8');
    for (const id of [
      'id="editor-live-preview-pane"',
      'id="editor-live-phone-mount"',
      'id="overview-search"',
      'id="trip-theme-atmosphere"',
    ]) {
      assert.ok(html.includes(id), `Expected admin.html to include ${id}`);
    }
    for (const preset of ATMOSPHERE_PRESETS) {
      assert.ok(html.includes(`data-atmosphere-swatch="${preset.id}"`), `Missing swatch for ${preset.id}`);
    }
  });
});
