import { describe, expect, it } from 'vitest'
import type { HomeGroup } from '../../../../shared/home'
import { USAGE_TOOLS } from '../../../../shared/usage'
import { layoutBoard, chipU } from './officeBoard'
import { layoutOffice, restSpots, robotSpots, ROOM, ROW_MAX, rowSizes, type PlacedRoom } from './officeLayout'
import type { OfficeChip, OfficeModel, OfficeRoom } from './officeModel'

// Ground plane: x to the right, z towards the viewer; "behind" means a smaller z.
const chip = (taskId: string, group: HomeGroup): OfficeChip => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, group, tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false,
})
const fullRoom = (key: string, chips: OfficeChip[] = [chip(`TASK-${key}-1`, 'you')], standing: OfficeRoom['standing'] = []): OfficeRoom =>
  ({ key, unfiled: false, open: chips.length, size: 'full', chips, standing })
const smallRoom = (key: string): OfficeRoom => ({ key, unfiled: false, open: 0, size: 'small', chips: [], standing: [] })
const model = (rooms: OfficeRoom[]): OfficeModel => ({ rooms, tools: [], resting: [] })

interface Box { x0: number; x1: number; z0: number; z1: number }
const boxOf = (r: { x: number; z: number; w: number; d: number }): Box => ({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z - r.d / 2, z1: r.z + r.d / 2 })
// At least `gap` of clear ground between the two rectangles (touching or closer fails).
const clear = (a: Box, b: Box, gap: number) => a.x1 + gap <= b.x0 + 1e-9 || b.x1 + gap <= a.x0 + 1e-9 || a.z1 + gap <= b.z0 + 1e-9 || b.z1 + gap <= a.z0 + 1e-9
const restBox = (r: { x: number; z: number; r: number }): Box => boxOf({ x: r.x, z: r.z, w: 2 * r.r, d: 2 * r.r })

const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda']
const seven = names.slice(0, 7).map((n) => fullRoom(n))
const fourSmall = names.slice(7).map(smallRoom)
const mixed = model([...seven, ...fourSmall])

describe('office layout', () => {
  it('row limit is three', () => {
    expect(ROW_MAX).toBe(3)
  })

  it.each([[0, []], [1, [1]], [3, [3]], [4, [2, 2]], [5, [3, 2]], [7, [3, 2, 2]]])('%i full rooms sit in rows of %j', (n, rows) => {
    expect(rowSizes(n)).toEqual(rows)
  })

  it('rooms never overlap each other or the rest spot, and the plinth holds them all', () => {
    const l = layoutOffice(mixed)
    expect(l.rooms).toHaveLength(11)
    const boxes = [...l.rooms.map(boxOf), restBox(l.rest)]
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(clear(boxes[i], boxes[j], ROOM.gap), `${i} vs ${j}`).toBe(true)
    const p = boxOf(l.plinth)
    for (const b of boxes) expect([b.x0 - p.x0, p.x1 - b.x1, b.z0 - p.z0, p.z1 - b.z1].every((s) => s >= ROOM.gap - 1e-9)).toBe(true)
  })

  it('the overlap check fails when two rooms touch', () => {
    const l = layoutOffice(model([fullRoom('Alpha'), fullRoom('Beta')]))
    const [a, b] = l.rooms
    expect(clear(boxOf(a), boxOf(b), ROOM.gap)).toBe(true)
    expect(clear(boxOf(a), boxOf({ ...b, x: a.x + (a.w + b.w) / 2 }), ROOM.gap)).toBe(false)
  })

  it('small rooms and the rest spot share the front row; full rooms sit behind', () => {
    const l = layoutOffice(mixed)
    const small = l.rooms.filter((r) => r.size === 'small')
    const full = l.rooms.filter((r) => r.size === 'full')
    expect(small.map((r) => r.row)).toEqual([0, 0, 0, 0])
    expect(new Set(small.map((r) => r.z))).toEqual(new Set([l.rest.z]))
    expect(full.map((r) => r.row)).toEqual([1, 1, 1, 2, 2, 3, 3])
    expect(l.rest.x).toBe(0)
    // smaller z is further from the viewer: every full room is behind the front row, and row k+1 behind row k
    const frontBack = Math.min(l.rest.z - l.rest.r, ...small.map((r) => r.z - r.d / 2))
    for (const r of full) expect(r.z + r.d / 2).toBeLessThan(frontBack)
    expect(full[3].z).toBeLessThan(full[0].z)
    expect(full[5].z).toBeLessThan(full[3].z)
    // alternating sides in order: first left, second right, third left, fourth right
    expect(small.map((r) => Math.sign(r.x))).toEqual([-1, 1, -1, 1])
    expect(Math.abs(small[2].x)).toBeGreaterThan(Math.abs(small[0].x))
  })

  it('full rooms keep the model order across rows and use the sizes of ROOM', () => {
    const l = layoutOffice(mixed)
    expect(l.rooms.filter((r) => r.size === 'full').map((r) => r.key)).toEqual(names.slice(0, 7))
    for (const r of l.rooms) expect([r.w, r.d, r.h]).toEqual([ROOM[r.size].w, ROOM[r.size].d, ROOM[r.size].h])
  })

  it('with no small rooms the front row still holds the rest spot', () => {
    const l = layoutOffice(model([fullRoom('Alpha')]))
    expect(l.rooms[0].row).toBe(1)
    expect(l.rooms[0].z + l.rooms[0].d / 2).toBeLessThan(l.rest.z - l.rest.r)
  })

  it('no rooms at all: a plinth with the rest spot and finite numbers', () => {
    const l = layoutOffice({ rooms: [], tools: [], resting: [] })
    expect([l.rooms, Number.isFinite(l.plinth.w) && l.plinth.w > 0, Number.isFinite(l.plinth.d) && l.plinth.d > 0]).toEqual([[], true, true])
    expect([l.rest.x, l.rest.z, l.rest.r, l.plinth.x, l.plinth.z].every(Number.isFinite)).toBe(true)
    const p = boxOf(l.plinth), r = restBox(l.rest)
    expect([r.x0 - p.x0, p.x1 - r.x1, r.z0 - p.z0, p.z1 - r.z1].every((s) => s >= ROOM.gap - 1e-9)).toBe(true)
  })

  it('each row is centred', () => {
    const l = layoutOffice(mixed)
    const rows = new Map<number, PlacedRoom[]>()
    for (const r of l.rooms.filter((x) => x.size === 'full')) rows.set(r.row, [...(rows.get(r.row) ?? []), r])
    expect([...rows.keys()]).toEqual([1, 2, 3])
    for (const list of rows.values()) {
      const left = Math.min(...list.map((r) => r.x - r.w / 2)), right = Math.max(...list.map((r) => r.x + r.w / 2))
      expect(left + right).toBeCloseTo(0, 9)
      expect(new Set(list.map((r) => r.z)).size).toBe(1)
    }
  })

  it('a row of three is as wide as three rooms and two gaps', () => {
    const l = layoutOffice(model(names.slice(0, 3).map((n) => fullRoom(n))))
    const xs = l.rooms.map((r) => r.x)
    expect(xs[1]).toBeCloseTo(0, 9)
    expect(xs[2] - xs[0]).toBeCloseTo(2 * (ROOM.full.w + ROOM.gap), 9)
  })
})

describe('robot spots', () => {
  const at = (tool: 'claude' | 'codex' | 'grok', taskId: string, time: number) => ({ tool, taskId, at: new Date(time).toISOString(), tasks: 1 })
  const chips = [chip('TASK-AL-1', 'you'), chip('TASK-AL-2', 'you'), chip('TASK-AL-3', 'close')]

  it('a robot stands under its chip; one that would collide steps forward', () => {
    // newest first: claude (TASK-AL-1), then codex on the same chip, then grok far away in the last column
    const room = fullRoom('Alpha', chips, [at('claude', 'TASK-AL-1', 3), at('codex', 'TASK-AL-1', 2), at('grok', 'TASK-AL-3', 1)])
    const board = layoutBoard(room)
    const spots = robotSpots(room, board)
    expect(spots.map((s) => [s.tool, s.taskId, s.step])).toEqual([['claude', 'TASK-AL-1', 0], ['codex', 'TASK-AL-1', 1], ['grok', 'TASK-AL-3', 0]])
    expect(spots[0].u).toBe(chipU(board, 'TASK-AL-1'))
    expect(spots[2].u).toBe(chipU(board, 'TASK-AL-3'))
    expect(Math.abs(spots[2].u - spots[0].u)).toBeGreaterThanOrEqual(ROOM.robotGap / ROOM.full.w)
    expect(spots[1].u).toBe(spots[0].u)
  })

  it('a third robot on the same chip takes the next step', () => {
    const room = fullRoom('Alpha', chips, [at('claude', 'TASK-AL-1', 3), at('codex', 'TASK-AL-1', 2), at('grok', 'TASK-AL-1', 1)])
    expect(robotSpots(room, layoutBoard(room)).map((s) => s.step)).toEqual([0, 1, 2])
  })

  it('robots whose chips are further apart than the gap share step 0', () => {
    // TASK-AL-1 sits in the first column, TASK-AL-3 in the last: well apart
    const room = fullRoom('Alpha', chips, [at('claude', 'TASK-AL-1', 3), at('codex', 'TASK-AL-3', 2)])
    const board = layoutBoard(room)
    const du = Math.abs((chipU(board, 'TASK-AL-1') as number) - (chipU(board, 'TASK-AL-3') as number))
    expect(du).toBeGreaterThanOrEqual(ROOM.robotGap / ROOM.full.w)
    expect(robotSpots(room, board).map((s) => s.step)).toEqual([0, 0])
  })

  it('robots whose chips are nearer than the gap do not share a step', () => {
    // TASK-AL-1 and TASK-AL-2 are neighbours in one column: nearer than the gap
    const room = fullRoom('Alpha', chips, [at('claude', 'TASK-AL-1', 3), at('codex', 'TASK-AL-2', 2)])
    const board = layoutBoard(room)
    const du = Math.abs((chipU(board, 'TASK-AL-1') as number) - (chipU(board, 'TASK-AL-2') as number))
    expect(du).toBeGreaterThan(0)
    expect(du).toBeLessThan(ROOM.robotGap / ROOM.full.w)
    expect(robotSpots(room, board).map((s) => s.step)).toEqual([0, 1])
  })

  it('a task whose chip is not shown stands in the middle', () => {
    const room = fullRoom('Alpha', chips, [at('claude', 'TASK-AL-MISSING', 1)])
    expect(robotSpots(room, layoutBoard(room)).map((s) => [s.u, s.step])).toEqual([[0.5, 0]])
  })

  it('a room with nobody standing has no spots', () => {
    const room = fullRoom('Alpha')
    expect(robotSpots(room, layoutBoard(room))).toEqual([])
  })
})

describe('rest spots', () => {
  const rest = { x: 0, z: 2, r: ROOM.restRadius }

  it('resting tools stand apart inside the rest spot', () => {
    const spots = restSpots([...USAGE_TOOLS], rest)
    expect(spots.map((s) => s.tool)).toEqual([...USAGE_TOOLS])
    for (const s of spots) expect(Math.hypot(s.x - rest.x, s.z - rest.z)).toBeLessThanOrEqual(rest.r)
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThan(0.5)
  })

  it('one tool stands in the middle and none gives nothing', () => {
    expect(restSpots(['claude'], rest)).toEqual([{ tool: 'claude', x: rest.x, z: rest.z }])
    expect(restSpots([], rest)).toEqual([])
  })
})
