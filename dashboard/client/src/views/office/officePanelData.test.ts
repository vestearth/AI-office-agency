import { describe, expect, it } from 'vitest'
import type { HomeGroup, HomeTask } from '../../../../shared/home'
import { buildOffice } from './officeModel'
import { detailOf, groupedChips, robotTasks } from './officePanelData'

const task = (taskId: string, project: string, group: HomeGroup, operator?: string, at?: string): HomeTask => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project, group, rule: 1, reason: { code: 'active' },
  idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: operator && at ? { operator, at } : null,
})
const proj = (name: string, prefix: string, open: number) => ({ name, prefixes: [prefix], open, listed: true })

const a1 = task('TASK-AL-1', 'Alpha', 'quiet', 'claude', '2026-01-02T00:00:00.000Z')
const a2 = task('TASK-AL-2', 'Alpha', 'you', 'codex', '2026-01-03T00:00:00.000Z')
const a3 = task('TASK-AL-3', 'Alpha', 'you', 'claude', '2026-01-04T00:00:00.000Z')
const a4 = task('TASK-AL-4', 'Alpha', 'hold')
const b1 = task('TASK-BE-1', 'Beta', 'work', 'claude', '2026-01-01T00:00:00.000Z')
const model = buildOffice({ projects: [proj('Alpha', 'AL', 4), proj('Beta', 'BE', 1), proj('Gamma', 'GA', 0)], tasks: [a1, a2, a3, a4, b1] })
const alpha = model.rooms[0]

describe('office panel data', () => {
  it('groups a room by the six groups in their fixed order and leaves empty groups out', () => {
    const groups = groupedChips(alpha)
    expect(groups.map((g) => g.group)).toEqual(['you', 'hold', 'quiet'])
    expect(groups.map((g) => g.chips.map((c) => c.taskId))).toEqual([['TASK-AL-2', 'TASK-AL-3'], ['TASK-AL-4'], ['TASK-AL-1']])
    expect(groupedChips(model.rooms[2])).toEqual([])
  })

  it('lists the tasks a robot moved last in a room, in the room order, and none for a robot that moved nothing', () => {
    expect(robotTasks(alpha, 'claude').map((c) => c.taskId)).toEqual(['TASK-AL-1', 'TASK-AL-3'])
    expect(robotTasks(alpha, 'codex').map((c) => c.taskId)).toEqual(['TASK-AL-2'])
    expect(robotTasks(alpha, 'grok')).toEqual([])
  })

  it('describes nothing for no selection and for a selection the model no longer holds', () => {
    expect(detailOf(model, null)).toBeNull()
    expect(detailOf(model, { kind: 'room', roomKey: 'Gone' })).toBeNull()
    expect(detailOf(model, { kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-9' })).toBeNull()
  })

  it('a selected room lists its groups', () => {
    const d = detailOf(model, { kind: 'room', roomKey: 'Alpha' })
    expect(d?.kind).toBe('room')
    if (d?.kind === 'room') {
      expect(d.room.key).toBe('Alpha')
      expect(d.groups.map((g) => g.group)).toEqual(['you', 'hold', 'quiet'])
    }
  })

  it('a selected robot names its room, the task it moved last there, and the tasks it moved in that room', () => {
    const d = detailOf(model, { kind: 'robot', tool: 'claude', roomKey: 'Alpha' })
    expect(d?.kind).toBe('robot')
    if (d?.kind === 'robot') {
      expect(d.room?.key).toBe('Alpha')
      expect(d.latest?.taskId).toBe('TASK-AL-3')
      expect(d.latest?.at).toBe('2026-01-04T00:00:00.000Z')
      expect(d.tasks.map((c) => c.taskId)).toEqual(['TASK-AL-1', 'TASK-AL-3'])
    }
  })

  it('a robot at the rest spot has no room, no task and no list', () => {
    const d = detailOf(model, { kind: 'robot', tool: 'grok', roomKey: null })
    expect(d).toEqual({ kind: 'robot', tool: 'grok', room: null, latest: null, tasks: [] })
  })

  it('a selected task carries its room and chip', () => {
    const d = detailOf(model, { kind: 'task', roomKey: 'Beta', taskId: 'TASK-BE-1' })
    expect(d?.kind).toBe('task')
    if (d?.kind === 'task') {
      expect(d.room.key).toBe('Beta')
      expect(d.chip.shortId).toBe('BE-1')
      expect(d.chip.group).toBe('work')
    }
  })
})
