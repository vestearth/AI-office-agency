import { describe, expect, it } from 'vitest';
import type { HomeGroup } from '../../../../shared/home';
import { BOARD, chipAt, chipU, layoutBoard, type BoardArea, type Rect } from './officeBoard';
import type { OfficeChip, OfficeRoom } from './officeModel';

const chip = (taskId: string, group: HomeGroup): OfficeChip => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, group, tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false,
});
const many = (group: HomeGroup, n: number): OfficeChip[] => Array.from({ length: n }, (_, i) => chip(`TASK-AL-${group}-${i + 1}`, group));
const room = (chips: OfficeChip[], standingIds: string[] = []): OfficeRoom => ({
  key: 'Alpha', unfiled: false, open: chips.length, size: 'full', chips,
  standing: standingIds.map((taskId) => ({ tool: 'claude' as const, taskId, at: '2026-01-01T00:00:00.000Z', tasks: 1 })),
});
const inside = (r: Rect, o: Rect) => o.x >= r.x && o.y >= r.y && o.x + o.w <= r.x + r.w && o.y + o.h <= r.y + r.h;
const apart = (a: Rect, b: Rect) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe('office board layout', () => {
  it('four columns in the home order and one shelf for quiet then hold', () => {
    const b = layoutBoard(room([chip('TASK-AL-1', 'hold'), chip('TASK-AL-2', 'quiet'), chip('TASK-AL-3', 'you')]))
    expect(b.columns.map((c) => c.groups)).toEqual([['you'], ['work'], ['other'], ['close']])
    expect([b.shelf.groups, b.shelf.chips.map((c) => [c.chip.taskId, c.held])]).toEqual([['quiet', 'hold'], [['TASK-AL-2', false], ['TASK-AL-1', true]]])
  })

  it('a column over its slots shows one fewer chip and counts the rest', () => {
    const b = layoutBoard(room(many('you', BOARD.columnSlots + 3)))
    expect([b.columns[0].chips.length, b.columns[0].more?.more, b.columns[0].count]).toEqual([BOARD.columnSlots - 1, 4, BOARD.columnSlots + 3])
  })

  it('a column at exactly its slots shows every chip and no overflow box', () => {
    const col = layoutBoard(room(many('work', BOARD.columnSlots))).columns[1]
    expect([col.chips.length, col.more, col.count]).toEqual([BOARD.columnSlots, null, BOARD.columnSlots])
  })

  it('a chip a robot stands at is never cut, and the order stays', () => {
    const chips = many('you', 100)
    const last = chips[99].taskId
    const col = layoutBoard(room(chips, [last])).columns[0]
    expect(col.chips.map((c) => c.chip.taskId)).toEqual([...chips.slice(0, BOARD.columnSlots - 2).map((c) => c.taskId), last])
    expect([col.chips.at(-1)?.standing, col.more?.more]).toEqual([true, 100 - (BOARD.columnSlots - 1)])
  })

  it('a standing chip already on show is kept in place and nothing else is cut', () => {
    const chips = many('you', 100)
    const col = layoutBoard(room(chips, [chips[2].taskId])).columns[0]
    expect(col.chips.map((c) => c.chip.taskId)).toEqual(chips.slice(0, BOARD.columnSlots - 1).map((c) => c.taskId))
    expect(col.chips.filter((c) => c.standing).map((c) => c.chip.taskId)).toEqual([chips[2].taskId])
  })

  it('a standing chip on the shelf follows the same rule with the shelf slots', () => {
    const quiet = many('quiet', BOARD.shelfSlots + 2)
    const hold = many('hold', 3)
    const target = hold[2].taskId
    const shelf = layoutBoard(room([...quiet, ...hold], [target])).shelf
    const ids = shelf.chips.map((c) => c.chip.taskId)
    expect(ids).toEqual([...quiet.slice(0, BOARD.shelfSlots - 2).map((c) => c.taskId), target])
    expect([shelf.chips.at(-1)?.held, shelf.chips.at(-1)?.standing, shelf.more?.more, shelf.count]).toEqual([true, true, BOARD.shelfSlots + 5 - (BOARD.shelfSlots - 1), BOARD.shelfSlots + 5])
  })

  it('boxes stay inside their area and never overlap', () => {
    const groups: HomeGroup[] = ['you', 'work', 'other', 'close', 'quiet', 'hold']
    const chips = groups.flatMap((g) => many(g, 100))
    const b = layoutBoard(room(chips, [chips[99].taskId, chips[599].taskId]))
    const areas: BoardArea[] = [...b.columns, b.shelf]
    const page: Rect = { x: 0, y: 0, w: BOARD.width, h: BOARD.height }
    expect(inside(page, b.header)).toBe(true)
    const all: Rect[] = [b.header]
    for (const a of areas) {
      expect(inside(page, a.rect) && inside(page, a.head) && apart(a.head, a.rect)).toBe(true)
      const boxes: Rect[] = [...a.chips, ...(a.more ? [a.more] : [])]
      expect(boxes.length).toBeGreaterThan(0)
      for (const box of boxes) expect(inside(a.rect, box)).toBe(true)
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(apart(boxes[i], boxes[j])).toBe(true)
      all.push(a.head, a.rect)
    }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(apart(all[i], all[j])).toBe(true)
    expect(areas.map((a) => a.chips.length + (a.more ? 1 : 0))).toEqual([...b.columns.map(() => BOARD.columnSlots), BOARD.shelfSlots])
  })

  it('chipAt finds the chip under a point and nothing between chips', () => {
    const b = layoutBoard(room([...many('you', BOARD.columnSlots + 2), ...many('hold', 2)]))
    const mid = (r: Rect) => [(r.x + r.w / 2) / BOARD.width, (r.y + r.h / 2) / BOARD.height] as const
    for (const box of [b.columns[0].chips[0], b.columns[0].chips[BOARD.columnSlots - 2], b.shelf.chips[1]]) {
      expect(chipAt(b, ...mid(box))).toBe(box.chip.taskId)
    }
    expect(chipAt(b, ...mid(b.header))).toBeNull()
    expect(chipAt(b, ...mid(b.columns[0].head))).toBeNull()
    expect(chipAt(b, ...mid(b.columns[0].more as Rect))).toBeNull()
    const [first, second] = b.columns[0].chips
    const gap = (first.x + first.w + second.x) / 2
    expect(chipAt(b, gap / BOARD.width, (first.y + first.h / 2) / BOARD.height)).toBeNull()
    expect(chipAt(b, -0.1, 0.5)).toBeNull()
    expect(chipAt(b, 1.1, 0.5)).toBeNull()
  })

  it('chipU is the middle of the chip across the board, and null for a task that is cut', () => {
    const chips = many('you', BOARD.columnSlots + 2)
    const b = layoutBoard(room([...chips, chip('TASK-AL-9', 'quiet')]))
    const box = b.columns[0].chips[1]
    expect(chipU(b, box.chip.taskId)).toBeCloseTo((box.x + box.w / 2) / BOARD.width, 10)
    const shelfBox = b.shelf.chips[0]
    expect(chipU(b, 'TASK-AL-9')).toBeCloseTo((shelfBox.x + shelfBox.w / 2) / BOARD.width, 10)
    expect(chipU(b, chips[BOARD.columnSlots].taskId)).toBeNull()
    expect(chipU(b, 'TASK-AL-404')).toBeNull()
    const u = chipU(b, box.chip.taskId) as number
    expect(u).toBeGreaterThan(0)
    expect(u).toBeLessThan(1)
  })

  it('an empty room has four empty columns and an empty shelf', () => {
    const b = layoutBoard(room([]))
    expect(b.columns).toHaveLength(4)
    for (const a of [...b.columns, b.shelf]) expect([a.count, a.chips, a.more]).toEqual([0, [], null])
    expect(chipAt(b, 0.5, 0.5)).toBeNull()
  })
})
