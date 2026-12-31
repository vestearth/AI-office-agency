import { describe, expect, it } from 'vitest';
import { spreadLabels, type LabelBox } from './labels';

const BOUNDS = { w: 400, h: 300 };
const clash = (a: LabelBox, b: LabelBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const clashes = (boxes: LabelBox[]) => boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => clash(a, b)).map((b) => `${a.id}+${b.id}`));
const outside = (boxes: LabelBox[]) => boxes.filter((b) => b.x < 0 || b.y < 0 || b.x + b.w > 400 || b.y + b.h > 300).map((b) => b.id);

describe('office labels', () => {
  it('spreadLabels leaves no two labels overlapping and keeps them inside the bounds', () => {
    const boxes: LabelBox[] = [
      { id: 'a', x: 100, y: 100, w: 90, h: 24 }, { id: 'b', x: 110, y: 104, w: 90, h: 24 }, { id: 'c', x: 90, y: 96, w: 90, h: 24 },
      { id: 'd', x: 380, y: 290, w: 60, h: 24 }, { id: 'e', x: 370, y: 285, w: 60, h: 24 }, { id: 'f', x: -30, y: -10, w: 80, h: 24 }, { id: 'g', x: -20, y: 5, w: 80, h: 24 },
    ];
    expect(clashes(boxes).length).toBeGreaterThan(3);
    const out = spreadLabels(boxes, BOUNDS);
    expect(clashes(out)).toEqual([]);
    expect(outside(out)).toEqual([]);
    expect(out.map((b) => [b.id, b.w, b.h])).toEqual(boxes.map((b) => [b.id, b.w, b.h]));
  });

  it('labels that are clear of each other stay where they are, and the first of a pair keeps its place', () => {
    const a = { id: 'a', x: 10, y: 10, w: 50, h: 20 };
    const b = { id: 'b', x: 200, y: 10, w: 50, h: 20 };
    const c = { id: 'c', x: 12, y: 16, w: 50, h: 20 };
    expect(spreadLabels([a, b], BOUNDS)).toEqual([a, b]);
    expect(spreadLabels([a, c], BOUNDS)).toEqual([a, { ...c, y: 32 }]);
  });

  it('a crowd that fills most of the bounds still comes apart', () => {
    const crowd = Array.from({ length: 24 }, (_, i): LabelBox => ({ id: String(i), x: 150, y: 140, w: 90, h: 22 }));
    const out = spreadLabels(crowd, BOUNDS);
    expect(clashes(out)).toEqual([]);
    expect(outside(out)).toEqual([]);
  });

  it('a label wider than the bounds starts at the left edge', () => {
    expect(spreadLabels([{ id: 'a', x: 50, y: 5, w: 500, h: 20 }], BOUNDS)).toEqual([{ id: 'a', x: 0, y: 5, w: 500, h: 20 }]);
  });
});
