export interface PinScreenInput {
  id: string;
  x: number;
  y: number;
  labelWidth: number;
}

export interface PinLayoutResult {
  id: string;
  offsetX: number;
  offsetY: number;
  showLabel: boolean;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function boxesIntersect(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function makePinCircleBox(px: number, py: number): Box {
  const r = 17;
  const cy = py - 18;
  return {
    left: px - r,
    top: cy - r,
    right: px + r,
    bottom: cy + r,
  };
}

function makeLabelBox(px: number, py: number, labelWidth: number): Box {
  const half = Math.max(24, labelWidth / 2) + 3;
  return {
    left: px - half,
    top: py + 4,
    right: px + half,
    bottom: py + 26,
  };
}

const MIN_PIN_CENTER_DISTANCE = 26;
const RING_1_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
const RING_2_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

export function computePinLayout(
  pins: PinScreenInput[],
  selectedId: string | null
): Record<string, PinLayoutResult> {
  const results: Record<string, PinLayoutResult> = {};
  if (pins.length === 0) return results;

  const ordered = [
    ...pins.filter((p) => p.id === selectedId),
    ...pins.filter((p) => p.id !== selectedId),
  ];

  // Step A: Gentle radial overlap separation for colliding pins
  const placed: Array<{ pin: PinScreenInput; px: number; py: number }> = [];

  for (const pin of ordered) {
    let bestX = pin.x;
    let bestY = pin.y;

    const minDistToPlaced = (cx: number, cy: number): number => {
      if (placed.length === 0) return Infinity;
      let min = Infinity;
      for (const other of placed) {
        const d = Math.hypot(cx - other.px, cy - other.py);
        if (d < min) min = d;
      }
      return min;
    };

    let bestDist = minDistToPlaced(pin.x, pin.y);
    if (bestDist < MIN_PIN_CENTER_DISTANCE) {
      let foundClear = false;
      const rings: Array<{ radius: number; angles: number[] }> = [
        { radius: 18, angles: RING_1_ANGLES },
        { radius: 32, angles: RING_2_ANGLES },
      ];
      for (const ring of rings) {
        if (foundClear) break;
        for (const deg of ring.angles) {
          const rad = (deg * Math.PI) / 180;
          const cx = pin.x + Math.cos(rad) * ring.radius;
          const cy = pin.y + Math.sin(rad) * ring.radius;
          const d = minDistToPlaced(cx, cy);
          if (d >= MIN_PIN_CENTER_DISTANCE) {
            bestX = cx;
            bestY = cy;
            bestDist = d;
            foundClear = true;
            break;
          }
          if (d > bestDist) {
            bestX = cx;
            bestY = cy;
            bestDist = d;
          }
        }
      }
    }

    placed.push({ pin, px: bestX, py: bestY });
  }

  // Step B: Label collision culling (never let any label bury any pin circle)
  const reservedBoxes: Box[] = placed.map((entry) => makePinCircleBox(entry.px, entry.py));

  for (const entry of placed) {
    const { pin, px, py } = entry;
    const isSelected = pin.id === selectedId;
    const labelBox = makeLabelBox(px, py, pin.labelWidth);
    let showLabel = false;

    if (isSelected) {
      showLabel = true;
      reservedBoxes.push(labelBox);
    } else {
      const collides = reservedBoxes.some((box) => boxesIntersect(labelBox, box));
      if (!collides) {
        showLabel = true;
        reservedBoxes.push(labelBox);
      }
    }

    results[pin.id] = {
      id: pin.id,
      offsetX: Math.round((px - pin.x) * 10) / 10,
      offsetY: Math.round((py - pin.y) * 10) / 10,
      showLabel,
    };
  }

  return results;
}
