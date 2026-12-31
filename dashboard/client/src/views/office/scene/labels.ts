// Keeps the HTML labels over the scene apart. Pure: pixels in, pixels out.

/** x, y = the label's top left corner in stage pixels. */
export interface LabelBox { id: string; x: number; y: number; w: number; h: number }

/** Clear pixels kept between two labels. */
const SPACE = 2;

const overlaps = (a: LabelBox, b: LabelBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Earlier labels keep their place; a later one that would cover them moves to the nearest free spot. Order and sizes stay the same. */
export function spreadLabels(boxes: LabelBox[], bounds: { w: number; h: number }): LabelBox[] {
  const placed: LabelBox[] = [];
  for (const box of boxes) {
    const maxX = Math.max(0, bounds.w - box.w);
    const maxY = Math.max(0, bounds.h - box.h);
    const inX = (x: number): number => Math.min(maxX, Math.max(0, x));
    const inY = (y: number): number => Math.min(maxY, Math.max(0, y));
    const home = { ...box, x: inX(box.x), y: inY(box.y) };
    // The nearest free spot touches the label's own row or column, an edge of the stage, or the side of a placed label.
    const xs = [home.x, 0, maxX, ...placed.flatMap((p) => [p.x - box.w - SPACE, p.x + p.w + SPACE])].filter((x) => x === inX(x));
    const ys = [home.y, 0, maxY, ...placed.flatMap((p) => [p.y - box.h - SPACE, p.y + p.h + SPACE])].filter((y) => y === inY(y));
    let best: LabelBox | null = null;
    let bestAway = Infinity;
    for (const x of xs) for (const y of ys) {
      const spot = { ...box, x, y };
      const away = Math.hypot(x - home.x, y - home.y);
      if (away < bestAway && !placed.some((p) => overlaps(p, spot))) { best = spot; bestAway = away; }
    }
    placed.push(best ?? home);
  }
  return placed;
}
