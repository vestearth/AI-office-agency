import { describe, expect, it } from 'vitest';
import type { HomeTask } from '../../../../../shared/home';
import { layoutBoard } from '../officeBoard';
import { layoutOffice } from '../officeLayout';
import { buildOffice } from '../officeModel';
import { buildOfficeScene } from './buildScene';
import { labelShown, spreadLabels, type LabelBox } from './labels';
import { colorsFrom } from './officeColors';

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

describe('which labels show', () => {
  const task = (taskId: string, project: string): HomeTask => ({
    taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project, group: 'you', rule: 1, reason: { code: 'active' },
    idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: { operator: 'claude', at: '2026-01-02T00:00:00.000Z' },
  });
  const project = (name: string, open: number) => ({ name, prefixes: [], open, listed: true });
  /** Four full rooms in two rows of two, Claude in each; Gamma is empty; Codex and Grok rest. */
  const model = buildOffice({
    projects: [project('Alpha', 1), project('Beta', 1), project('Alpha2', 1), project('Beta2', 1), project('Gamma', 0)],
    tasks: [task('TASK-AL-1', 'Alpha'), task('TASK-BE-1', 'Beta'), task('TASK-AL-2', 'Alpha2'), task('TASK-BE-2', 'Beta2')],
  });
  const layout = layoutOffice(model);
  const { anchors } = buildOfficeScene({
    model, layout, colors: colorsFrom(() => '#404040'), boardCanvas: () => null,
    boards: new Map(model.rooms.filter((r) => r.size === 'full').map((r) => [r.key, layoutBoard(r)])),
  });
  const shown = (zoomed: string | null, width: number) => anchors.filter((a) => labelShown(a, zoomed, width)).map((a) => a.id).sort();
  const ROOMS = ['room:Alpha', 'room:Alpha2', 'room:Beta', 'room:Beta2', 'room:Gamma'];

  it('the layout puts the full room nearest the viewer in row 1, and the next one behind it in row 2', () => {
    expect(layout.rooms.map((r) => [r.key, r.row])).toEqual([['Alpha', 1], ['Beta', 1], ['Alpha2', 2], ['Beta2', 2], ['Gamma', 0]]);
    const z = (key: string) => layout.rooms.find((r) => r.key === key)!.z;
    expect(z('Alpha')).toBeGreaterThan(z('Alpha2'));
  });

  it('whole office: every room is named, and the robots of the rest pad and of row 1, the front row of full rooms; not those of row 2', () => {
    expect(shown(null, 1000)).toEqual(['robot:claude:Alpha', 'robot:claude:Beta', 'robot:codex:rest', 'robot:grok:rest', ...ROOMS]);
  });

  it('whole office: robots are named from 560 pixels of stage width, rooms at any width', () => {
    expect(shown(null, 560)).toEqual(['robot:claude:Alpha', 'robot:claude:Beta', 'robot:codex:rest', 'robot:grok:rest', ...ROOMS]);
    expect(shown(null, 559)).toEqual(ROOMS);
  });

  it('one room framed: its own names only, in the back row and on a narrow stage too', () => {
    expect(shown('Beta2', 1000)).toEqual(['robot:claude:Beta2', 'room:Beta2']);
    expect(shown('Beta2', 343)).toEqual(['robot:claude:Beta2', 'room:Beta2']);
    expect(shown('Alpha', 1000)).toEqual(['robot:claude:Alpha', 'room:Alpha']);
    expect(shown('Gamma', 1000)).toEqual(['room:Gamma']);
  });
});
