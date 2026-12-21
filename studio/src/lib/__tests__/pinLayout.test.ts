import { describe, expect, it } from 'vitest';
import { computePinLayout } from '../pinLayout';

describe('computePinLayout', () => {
  it('keeps isolated pins at zero offset with all labels visible', () => {
    const layout = computePinLayout(
      [
        { id: 'a', x: 100, y: 100, labelWidth: 90 },
        { id: 'b', x: 320, y: 180, labelWidth: 100 },
        { id: 'c', x: 540, y: 260, labelWidth: 80 },
      ],
      null
    );

    expect(layout.a).toEqual({ id: 'a', offsetX: 0, offsetY: 0, showLabel: true });
    expect(layout.b).toEqual({ id: 'b', offsetX: 0, offsetY: 0, showLabel: true });
    expect(layout.c).toEqual({ id: 'c', offsetX: 0, offsetY: 0, showLabel: true });
  });

  it('separates overlapping pins and hides colliding labels while preserving selectedId label', () => {
    const pins = [
      { id: 'p1', x: 200, y: 200, labelWidth: 120 },
      { id: 'p2', x: 202, y: 201, labelWidth: 120 },
      { id: 'p3', x: 201, y: 199, labelWidth: 120 },
    ];
    const layout = computePinLayout(pins, 'p2');

    const placed = pins.map((p) => ({
      id: p.id,
      px: p.x + layout[p.id].offsetX,
      py: p.y + layout[p.id].offsetY,
    }));

    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const dist = Math.hypot(placed[i].px - placed[j].px, placed[i].py - placed[j].py);
        expect(dist).toBeGreaterThanOrEqual(16);
      }
    }

    expect(layout.p2.showLabel).toBe(true);
    expect(layout.p2.offsetX).toBe(0);
    expect(layout.p2.offsetY).toBe(0);
    // At least one colliding non-selected label is hidden
    expect(!layout.p1.showLabel || !layout.p3.showLabel).toBe(true);
  });

  it('hides a label when it would collide with another pin circle', () => {
    // Upper pin's label box sits around y=104..126, right over lower pin's circle around y=102..138
    const layout = computePinLayout(
      [
        { id: 'upper', x: 300, y: 100, labelWidth: 120 },
        { id: 'lower', x: 300, y: 138, labelWidth: 100 },
      ],
      null
    );

    expect(layout.upper.offsetX).toBe(0);
    expect(layout.upper.offsetY).toBe(0);
    expect(layout.lower.offsetX).toBe(0);
    expect(layout.lower.offsetY).toBe(0);
    expect(layout.upper.showLabel).toBe(false);
    expect(layout.lower.showLabel).toBe(true);
  });
});
