import { describe, expect, it } from 'vitest'
import type { HomeGroup, HomeTask } from '../../../../shared/home'
import { buildOffice } from './officeModel'
import { initialView, leavesRoom, phoneRooms, reduceOffice, type KeyFacts, type OfficeView } from './officeState'

const task = (taskId: string, project: string, group: HomeGroup, operator?: string, at?: string): HomeTask => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project, group, rule: 1, reason: { code: 'active' },
  idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: operator && at ? { operator, at } : null,
})
const proj = (name: string, prefix: string, open: number) => ({ name, prefixes: [prefix], open, listed: true })

const alpha1 = task('TASK-AL-1', 'Alpha', 'you', 'claude', '2026-01-02T00:00:00.000Z')
const alpha2 = task('TASK-AL-2', 'Alpha', 'work', 'codex', '2026-01-03T00:00:00.000Z')
const beta1 = task('TASK-BE-1', 'Beta', 'work', 'claude', '2026-01-01T00:00:00.000Z')
// Alpha and Beta both have open work; Claude stands in both rooms (Alpha first), Codex only in Alpha, Grok rests.
const two = buildOffice({ projects: [proj('Alpha', 'AL', 2), proj('Beta', 'BE', 1)], tasks: [alpha1, alpha2, beta1] })
const onlyAlpha = buildOffice({ projects: [proj('Alpha', 'AL', 2)], tasks: [alpha1, alpha2] })
const blank: OfficeView = { focus: null, selection: null, phoneRoom: 'Alpha' }

describe('office state', () => {
  it('the first view has nothing focused and the phone shows the first room with open work', () => {
    expect(initialView(two)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
    expect(initialView({ rooms: [], tools: [], resting: [] })).toEqual({ focus: null, selection: null, phoneRoom: null })
  })

  it('a room action focuses and selects that room', () => {
    expect(reduceOffice(blank, { type: 'room', roomKey: 'Beta' }, two)).toEqual({ focus: 'Beta', selection: { kind: 'room', roomKey: 'Beta' }, phoneRoom: 'Alpha' })
  })

  it('a robot in a room focuses that room and selects the robot', () => {
    expect(reduceOffice(blank, { type: 'robot', tool: 'claude', roomKey: 'Beta' }, two))
      .toEqual({ focus: 'Beta', selection: { kind: 'robot', tool: 'claude', roomKey: 'Beta' }, phoneRoom: 'Alpha' })
  })

  it('a robot at the rest spot is selected without moving the focus', () => {
    const focused: OfficeView = { focus: 'Beta', selection: null, phoneRoom: 'Alpha' }
    expect(reduceOffice(focused, { type: 'robot', tool: 'grok', roomKey: null }, two))
      .toEqual({ focus: 'Beta', selection: { kind: 'robot', tool: 'grok', roomKey: null }, phoneRoom: 'Alpha' })
  })

  it('a task action focuses its room and selects the task', () => {
    expect(reduceOffice(blank, { type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-2' }, two))
      .toEqual({ focus: 'Alpha', selection: { kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-2' }, phoneRoom: 'Alpha' })
  })

  it('overview clears the focus and the selection', () => {
    const view = reduceOffice(blank, { type: 'task', roomKey: 'Beta', taskId: 'TASK-BE-1' }, two)
    expect(reduceOffice(view, { type: 'overview' }, two)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
  })

  it('choosing a phone room sets it, focuses it and clears the selection', () => {
    const view = reduceOffice(blank, { type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' }, two)
    expect(reduceOffice(view, { type: 'phoneRoom', roomKey: 'Beta' }, two)).toEqual({ focus: 'Beta', selection: null, phoneRoom: 'Beta' })
  })

  it('pressing a tool goes to its robot in the first room', () => {
    expect(reduceOffice(blank, { type: 'tool', tool: 'claude' }, two))
      .toEqual({ focus: 'Alpha', selection: { kind: 'robot', tool: 'claude', roomKey: 'Alpha' }, phoneRoom: 'Alpha' })
  })

  it('pressing a tool again moves to its robot in the next room, then wraps', () => {
    const first = reduceOffice(blank, { type: 'tool', tool: 'claude' }, two)
    const second = reduceOffice(first, { type: 'tool', tool: 'claude' }, two)
    expect(second.focus).toBe('Beta')
    expect(second.selection).toEqual({ kind: 'robot', tool: 'claude', roomKey: 'Beta' })
    const third = reduceOffice(second, { type: 'tool', tool: 'claude' }, two)
    expect(third.focus).toBe('Alpha')
    expect(third.selection).toEqual({ kind: 'robot', tool: 'claude', roomKey: 'Alpha' })
  })

  it('a tool that is not currently selected starts from its first room even if another tool is selected', () => {
    const claudeInBeta = reduceOffice(blank, { type: 'robot', tool: 'claude', roomKey: 'Beta' }, two)
    expect(reduceOffice(claudeInBeta, { type: 'tool', tool: 'codex' }, two).selection).toEqual({ kind: 'robot', tool: 'codex', roomKey: 'Alpha' })
  })

  it('a tool with no room selects its robot at the rest spot and keeps the focus', () => {
    const focused: OfficeView = { focus: 'Beta', selection: null, phoneRoom: 'Alpha' }
    expect(reduceOffice(focused, { type: 'tool', tool: 'grok' }, two))
      .toEqual({ focus: 'Beta', selection: { kind: 'robot', tool: 'grok', roomKey: null }, phoneRoom: 'Alpha' })
  })

  it('phone rooms list rooms with open work first', () => {
    const m = buildOffice({ projects: [proj('Empty', 'EM', 0), proj('Alpha', 'AL', 2), proj('Idle', 'ID', 0), proj('Beta', 'BE', 1)], tasks: [alpha1, alpha2, beta1] })
    expect(m.rooms.map((r) => r.key)).toEqual(['Empty', 'Alpha', 'Idle', 'Beta'])
    expect(phoneRooms(m)).toEqual(['Alpha', 'Beta', 'Empty', 'Idle'])
    expect(initialView(m).phoneRoom).toBe('Alpha')
  })

  it('after a reload, a focused room that is gone returns to the overview', () => {
    const view = reduceOffice(initialView(two), { type: 'task', roomKey: 'Beta', taskId: 'TASK-BE-1' }, two)
    expect(reduceOffice(view, { type: 'sync' }, onlyAlpha)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
  })

  it('a selected task that closed is dropped but the room stays focused', () => {
    const view = reduceOffice(blank, { type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-2' }, two)
    const afterClose = buildOffice({ projects: [proj('Alpha', 'AL', 1), proj('Beta', 'BE', 1)], tasks: [alpha1, beta1] })
    expect(reduceOffice(view, { type: 'sync' }, afterClose)).toEqual({ focus: 'Alpha', selection: null, phoneRoom: 'Alpha' })
  })

  it('a robot that no longer stands in its room is dropped on reload', () => {
    const view = reduceOffice(blank, { type: 'robot', tool: 'codex', roomKey: 'Alpha' }, two)
    const codexGone = buildOffice({ projects: [proj('Alpha', 'AL', 1), proj('Beta', 'BE', 1)], tasks: [alpha1, beta1] })
    expect(reduceOffice(view, { type: 'sync' }, codexGone)).toEqual({ focus: 'Alpha', selection: null, phoneRoom: 'Alpha' })
  })

  it('a robot at the rest spot is dropped on reload once that tool has moved a task', () => {
    const view = reduceOffice(blank, { type: 'robot', tool: 'grok', roomKey: null }, two)
    const grokWorks = buildOffice({ projects: [proj('Alpha', 'AL', 2)], tasks: [alpha1, task('TASK-AL-2', 'Alpha', 'work', 'grok', '2026-01-03T00:00:00.000Z')] })
    expect(reduceOffice(view, { type: 'sync' }, grokWorks)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
  })

  it('a phone room that is gone falls back to the first room with open work on reload', () => {
    const view = reduceOffice(blank, { type: 'phoneRoom', roomKey: 'Beta' }, two)
    expect(reduceOffice(view, { type: 'sync' }, onlyAlpha)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
  })

  it('a view made before data arrived takes the first room with open work on its first reload', () => {
    const empty = { rooms: [], tools: [], resting: [] }
    const early = initialView(empty)
    expect(early.phoneRoom).toBeNull()
    expect(reduceOffice(early, { type: 'sync' }, two)).toEqual({ focus: null, selection: null, phoneRoom: 'Alpha' })
    expect(reduceOffice(early, { type: 'sync' }, empty)).toBe(early)
  })

  it('a reload that changes nothing returns the same object', () => {
    const view = reduceOffice(blank, { type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' }, two)
    expect(reduceOffice(view, { type: 'sync' }, two)).toBe(view)
  })

  it('actions naming a room, task or tool the model does not have are ignored', () => {
    expect(reduceOffice(blank, { type: 'room', roomKey: 'Gone' }, two)).toBe(blank)
    expect(reduceOffice(blank, { type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-9' }, two)).toBe(blank)
    expect(reduceOffice(blank, { type: 'task', roomKey: 'Gone', taskId: 'TASK-AL-1' }, two)).toBe(blank)
    expect(reduceOffice(blank, { type: 'robot', tool: 'claude', roomKey: 'Gone' }, two)).toBe(blank)
    expect(reduceOffice(blank, { type: 'phoneRoom', roomKey: 'Gone' }, two)).toBe(blank)
    expect(reduceOffice(blank, { type: 'tool', tool: 'claude' }, { rooms: [], tools: [], resting: [] })).toBe(blank)
  })
})

describe('the key that goes back to the whole office', () => {
  const press = (over: Partial<KeyFacts> = {}) => leavesRoom({ key: 'Escape', handled: false, inPage: true, tag: 'BUTTON', editable: false, ...over })

  it('Escape on a button or on the page itself goes back', () => {
    expect(press()).toBe(true)
    expect(press({ tag: 'DIV' })).toBe(true)
  })

  it('another key does not', () => {
    expect(press({ key: 'Enter' })).toBe(false)
  })

  it('Escape outside the page, as in the menu of the frame, does not', () => {
    expect(press({ inPage: false })).toBe(false)
  })

  it('Escape in a field, a select or editable text does not', () => {
    expect(['INPUT', 'TEXTAREA', 'SELECT'].map((tag) => press({ tag }))).toEqual([false, false, false])
    expect(press({ tag: 'DIV', editable: true })).toBe(false)
  })

  it('Escape that something else already handled does not', () => {
    expect(press({ handled: true })).toBe(false)
  })
})
