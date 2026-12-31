// Where every chip sits on a room's board, in pixels of the board texture. Pure: no canvas, no colours.
import type { HomeGroup } from '../../../../shared/home';
import type { OfficeChip, OfficeRoom } from './officeModel';

export const BOARD_COLUMNS = ['you', 'work', 'other', 'close'] as const;
export const BOARD_SHELF = ['quiet', 'hold'] as const;

// Sizes follow the chosen sample: 1280x720 texture, 32 px margin, 92 px header band, columns above a lower shelf.
const MARGIN = 32;
const GAP = 16;
const CHIP_H = 46;
const CHIP_GAP = 12;
const PAD = 12;
const HEAD_H = 52;
const MIN_CHIP_W = 124;
const COLUMN_ROWS = 4;
const SHELF_ROWS = 2;
const WIDTH = 1280;
const HEIGHT = 720;
const COLUMNS_Y = 92;
const COLUMNS_H = 348;
const SHELF_Y = 462;

const AREA_W = WIDTH - 2 * MARGIN;
const COLUMN_W = Math.floor((AREA_W - GAP * (BOARD_COLUMNS.length - 1)) / BOARD_COLUMNS.length);
const perRow = (w: number): number => Math.max(1, Math.floor((w - PAD) / (MIN_CHIP_W + CHIP_GAP)));

/** Pixels of the board texture. columnSlots and shelfSlots count chip slots, the "+N" box included. */
export const BOARD = {
  width: WIDTH,
  height: HEIGHT,
  columnSlots: perRow(COLUMN_W) * COLUMN_ROWS,
  shelfSlots: perRow(AREA_W) * SHELF_ROWS,
};

export interface Rect { x: number; y: number; w: number; h: number }
export interface ChipBox extends Rect { chip: OfficeChip; held: boolean; standing: boolean }
export interface MoreBox extends Rect { more: number }
/** head is the heading line (group name and count); rect holds the chips. */
export interface BoardArea { groups: HomeGroup[]; head: Rect; rect: Rect; count: number; chips: ChipBox[]; more: MoreBox | null }
/** header is the board title line above the columns. */
export interface BoardLayout { header: Rect; columns: BoardArea[]; shelf: BoardArea }

/** Which tasks of the area get a slot: the first ones, but every task a robot stands at stays, order kept. */
function pick(tasks: OfficeChip[], slots: number, standing: Set<string>): OfficeChip[] {
  if (tasks.length <= slots) return tasks;
  const keep = new Set(tasks.slice(0, slots - 1));
  for (const t of tasks) {
    if (!standing.has(t.taskId) || keep.has(t)) continue;
    if (keep.size >= slots - 1) {
      let drop: OfficeChip | null = null;
      for (const k of keep) if (!standing.has(k.taskId)) drop = k;
      if (drop === null) continue;
      keep.delete(drop);
    }
    keep.add(t);
  }
  return tasks.filter((t) => keep.has(t));
}

function layoutArea(groups: HomeGroup[], tasks: OfficeChip[], x: number, y: number, w: number, h: number, slots: number, standing: Set<string>): BoardArea {
  const head: Rect = { x, y, w, h: HEAD_H };
  const rect: Rect = { x, y: y + HEAD_H, w, h: h - HEAD_H };
  const per = perRow(w);
  const cw = Math.floor((w - PAD - per * CHIP_GAP) / per);
  const at = (i: number): Rect => ({
    x: rect.x + PAD + (i % per) * (cw + CHIP_GAP), y: rect.y + PAD + Math.floor(i / per) * (CHIP_H + CHIP_GAP), w: cw, h: CHIP_H,
  });
  const shown = pick(tasks, slots, standing);
  const chips = shown.map((chip, i): ChipBox => ({ ...at(i), chip, held: chip.group === 'hold', standing: standing.has(chip.taskId) }));
  const more = shown.length < tasks.length ? { ...at(shown.length), more: tasks.length - shown.length } : null;
  return { groups, head, rect, count: tasks.length, chips, more };
}

export function layoutBoard(room: OfficeRoom): BoardLayout {
  const standing = new Set(room.standing.map((s) => s.taskId));
  const of = (g: HomeGroup): OfficeChip[] => room.chips.filter((c) => c.group === g);
  const columns = BOARD_COLUMNS.map((g, i) =>
    layoutArea([g], of(g), MARGIN + i * (COLUMN_W + GAP), COLUMNS_Y, COLUMN_W, COLUMNS_H, BOARD.columnSlots, standing));
  const shelf = layoutArea([...BOARD_SHELF], BOARD_SHELF.flatMap(of), MARGIN, SHELF_Y, AREA_W, HEIGHT - MARGIN - SHELF_Y, BOARD.shelfSlots, standing);
  return { header: { x: MARGIN, y: 16, w: AREA_W, h: 60 }, columns, shelf };
}

function boxes(board: BoardLayout): ChipBox[] {
  return [...board.columns, board.shelf].flatMap((a) => a.chips);
}

/** u, v run 0..1 from the board's top left; returns the taskId of the chip under that point. */
export function chipAt(board: BoardLayout, u: number, v: number): string | null {
  const x = u * BOARD.width;
  const y = v * BOARD.height;
  const hit = boxes(board).find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
  return hit ? hit.chip.taskId : null;
}

/** The chip's horizontal middle across the board, 0..1; null when the task is not on the board. */
export function chipU(board: BoardLayout, taskId: string): number | null {
  const box = boxes(board).find((b) => b.chip.taskId === taskId);
  return box ? (box.x + box.w / 2) / BOARD.width : null;
}
