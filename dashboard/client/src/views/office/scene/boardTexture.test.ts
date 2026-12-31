import { describe, expect, it } from 'vitest';
import type { HomeGroup } from '../../../../../shared/home';
import { layoutBoard } from '../officeBoard';
import type { OfficeChip, OfficeRoom } from '../officeModel';
import { drawBoard } from './boardTexture';
import { colorsFrom } from './officeColors';

const VALUES: Record<string, string> = {
  '--text-1': '#f1f1f1', '--text-2': '#d1d1d1', '--text-3': '#a1a1a1', '--g-you': '#f5b759', '--g-quiet': '#ff9483', '--g-hold': '#8d89a3',
  '--tool-claude': '#a78bfa', '--tool-grok': '#ff7ad9', '--font-sans': 'Sans', '--font-mono': 'Mono',
};
const colors = colorsFrom((n) => VALUES[n] ?? '#101010');
const LABELS: Record<HomeGroup, string> = { you: 'You', work: 'Work', other: 'Other', close: 'Close', quiet: 'Quiet', hold: 'Hold' };
const HEAD = { title: 'Alpha', openLine: '3 open', empty: 'none', labels: LABELS };

interface Stroke { color: string; width: number; dash: number[]; x: number; y: number }
interface Text { text: string; color: string; font: string }

/** A canvas context that writes down what is drawn; every letter is 10 px wide. */
function recorder() {
  const strokes: Stroke[] = [];
  const fills: { color: string; x: number; y: number }[] = [];
  const texts: Text[] = [];
  let dash: number[] = [];
  let at = { x: 0, y: 0 };
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    clearRect() {}, beginPath() {}, closePath() {}, save() {}, restore() {},
    roundRect(x: number, y: number) { at = { x, y }; },
    arc(x: number, y: number) { at = { x, y }; },
    setLineDash(d: number[]) { dash = d; },
    measureText: (t: string) => ({ width: [...t].length * 10 }),
    fill() { fills.push({ color: ctx.fillStyle, ...at }); },
    stroke() { strokes.push({ color: ctx.strokeStyle, width: ctx.lineWidth, dash, ...at }); },
    fillText(text: string) { texts.push({ text, color: ctx.fillStyle, font: ctx.font }); },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes, fills, texts };
}

const chip = (n: number, group: HomeGroup, over: Partial<OfficeChip> = {}): OfficeChip => ({
  taskId: `TASK-AL-${n}`, shortId: `AL-${n}`, title: `title ${n}`, group, tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false, ...over,
});
const room = (chips: OfficeChip[], standing: OfficeRoom['standing'] = []): OfficeRoom => ({ key: 'Alpha', unfiled: false, open: chips.length, size: 'full', chips, standing });
function draw(r: OfficeRoom) {
  const board = layoutBoard(r);
  const rec = recorder();
  drawBoard(rec.ctx, board, HEAD, colors);
  const box = (taskId: string) => [...board.columns, board.shelf].flatMap((a) => a.chips).find((c) => c.chip.taskId === taskId)!;
  return { ...rec, strokeOf: (id: string) => rec.strokes.find((s) => s.x === box(id).x && s.y === box(id).y)!, fillOf: (id: string) => rec.fills.find((s) => s.x === box(id).x && s.y === box(id).y)! };
}

describe('board drawing', () => {
  it('a chip takes the colour of its tool, and grey when no tool or an unreadable file stands behind it', () => {
    const d = draw(room([chip(1, 'you', { tool: 'claude' }), chip(2, 'you'), chip(3, 'you', { tool: 'grok', unreadable: true })]));
    expect(d.strokeOf('TASK-AL-1').color).toBe('#a78bfaff');
    expect(d.strokeOf('TASK-AL-2').color).toBe('#a1a1a1ff');
    expect(d.strokeOf('TASK-AL-3').color).toBe('#a1a1a1ff');
  });

  it('a chip a robot stands at is stronger, and a held one has a dashed edge', () => {
    const at = '2026-01-02T00:00:00.000Z';
    const d = draw(room([chip(1, 'you', { tool: 'claude' }), chip(2, 'you', { tool: 'claude' }), chip(3, 'hold', { tool: 'claude' })], [{ tool: 'claude', taskId: 'TASK-AL-1', at, tasks: 3 }]));
    expect(parseInt(d.fillOf('TASK-AL-1').color.slice(7), 16)).toBeGreaterThan(2 * parseInt(d.fillOf('TASK-AL-2').color.slice(7), 16) - 1);
    expect(d.strokeOf('TASK-AL-1').width).toBeGreaterThan(d.strokeOf('TASK-AL-2').width);
    expect(d.strokeOf('TASK-AL-1').dash).toEqual([]);
    expect(d.strokeOf('TASK-AL-2').dash).toEqual([]);
    expect(d.strokeOf('TASK-AL-3').dash.length).toBe(2);
  });

  it('the board names the project, every group in its own colour with its count, and says when a column is empty', () => {
    const d = draw(room([chip(1, 'you'), chip(2, 'quiet'), chip(3, 'hold')]));
    const said = d.texts.map((t) => t.text);
    expect(said.slice(0, 2)).toEqual(['Alpha', '3 open']);
    expect(d.texts.find((t) => t.text === 'You')!.color).toBe('#f5b759ff');
    expect(d.texts.find((t) => t.text === 'Quiet')!.color).toBe('#ff9483ff');
    expect(d.texts.find((t) => t.text === 'Hold')!.color).toBe('#8d89a3ff');
    expect(said.filter((t) => /^\d+$/.test(t))).toEqual(['1', '0', '0', '0', '2']);
    expect(said.filter((t) => t === 'none').length).toBe(3);
    expect(d.texts.find((t) => t.text === 'AL-1')!.font).toContain('Mono');
  });

  it('a column with more tasks than places ends in the number left out', () => {
    const d = draw(room(Array.from({ length: 11 }, (_, i) => chip(i + 1, 'you'))));
    expect(d.texts.map((t) => t.text)).toContain('+4');
    expect(d.texts.map((t) => t.text)).toContain('AL-7');
    expect(d.texts.map((t) => t.text)).not.toContain('AL-8');
  });

  it('an id too long for its chip is cut with an ellipsis', () => {
    const d = draw(room([chip(1, 'you', { shortId: 'ALPHABETICAL-1234' })]));
    expect(d.texts.map((t) => t.text)).toContain('ALPHABET…');
  });
});
