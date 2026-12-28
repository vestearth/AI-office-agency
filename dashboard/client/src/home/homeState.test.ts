import { describe, expect, it } from 'vitest'
import type { HomeGroup, HomeResponse, HomeTask } from '../../../shared/home'
import {
  INITIAL_VIEW, LIST_ORDER, busiestGroup, centerText, countCards, heatCells, listEmptyText, moveCell, reduceView, searchResult, taskGroups, todayIn,
  visibleCounts, visibleQuestions, visibleTasks, type HomeView, type HomeViewAction,
} from './homeState'

const task = (n: string, project: string, group: HomeGroup, title: string, idleDays: number | null = 1): HomeTask => ({
  taskId: `TASK-${n}`, shortId: n, title, project, group, rule: 1, reason: { code: 'active' }, idleDays,
  unreadable: false, busy: false, answered: null,
})

const TASKS: HomeTask[] = [
  task('AL-1', 'Alpha', 'work', 'Build the list', 2),
  task('AL-2', 'Alpha', 'you', 'Answer the gate', 5),
  task('BE-1', 'Beta', 'quiet', 'Old cleanup', 30),
  task('BE-2', 'Beta', 'you', 'Pick a provider', 3),
  task('AL-4', 'Alpha', 'hold', 'Paused thing', 9),
  task('BE-3', 'Beta', 'close', 'Ready to close', 1),
  task('AL-5', 'Alpha', 'other', 'Waits on Dana', 4),
  task('BE-4', 'Beta', 'work', 'Second build', 7),
]

function counts(tasks: HomeTask[]): HomeResponse['counts'] {
  const out = {} as HomeResponse['counts']
  for (const g of ['you', 'work', 'other', 'close', 'hold', 'quiet'] as HomeGroup[]) {
    const of = tasks.filter((t) => t.group === g)
    const idle = of.map((t) => t.idleDays).filter((d): d is number => d !== null)
    out[g] = { tasks: of.length, oldestDays: idle.length ? Math.max(...idle) : null }
  }
  return out
}

const question = (id: string, project: string, taskIds: string[]): HomeResponse['questions'][number] => ({
  id, kind: 'general', project, taskIds, waitingDays: 1, text: null, detail: null, textFrom: null,
  grantTargets: [], due: null, alsoWaits: [],
})

const HOME: HomeResponse = {
  generatedAt: '2026-12-26T10:00:00Z', timezone: 'Asia/Bangkok', openTotal: TASKS.length, counts: counts(TASKS),
  tasks: TASKS,
  questions: [question('TASK-AL-2', 'Alpha', ['TASK-AL-2']), question('ref:TASK-BE-1', 'Beta', ['TASK-BE-2', 'TASK-BE-1']), question('TASK-BE-2x', 'Beta', ['TASK-BE-3'])],
  projects: [{ name: 'Alpha', prefixes: ['AL'], open: 4 }, { name: 'Beta', prefixes: ['BE'], open: 4 }],
  days: [], agents: [], coverage: { tasksWithOperator: 0, tasksTotal: 8 }, attentionElsewhere: 0,
  closedIds: ['TASK-AL-3', 'TASK-BE-9'], reachProblem: null,
}
const EMPTY: HomeResponse = { ...HOME, openTotal: 0, counts: counts([]), tasks: [], questions: [], days: [], closedIds: [], projects: [] }

const act = (view: HomeView, action: HomeViewAction, home = HOME) => reduceView(view, action, home)
const ids = (tasks: HomeTask[]) => tasks.map((t) => t.shortId)

describe('home view state', () => {
  it('counts under a project filter add up to that project\'s open tasks', () => {
    const view = act(INITIAL_VIEW, { type: 'project', name: 'Alpha' })
    const c = visibleCounts(HOME, view)
    expect(Object.values(c).reduce((n, g) => n + g.tasks, 0)).toBe(4)
    expect(c.you).toEqual({ tasks: 1, oldestDays: 5 })
    expect(c.quiet).toEqual({ tasks: 0, oldestDays: null })
    expect(visibleCounts(HOME, INITIAL_VIEW)).toBe(HOME.counts)
    expect(visibleCounts(HOME, { ...view, query: 'zzz', only: ['TASK-AL-1'] })).toEqual(c)
  })

  it('pressing the same project again clears the filter', () => {
    const on = act(INITIAL_VIEW, { type: 'project', name: 'Alpha' })
    expect(on.project).toBe('Alpha')
    expect(act(on, { type: 'project', name: 'Alpha' }).project).toBeNull()
  })

  it('changing project clears only and drops a selection or focus that is no longer visible', () => {
    const view: HomeView = { project: 'Alpha', selected: 'TASK-AL-1', focus: 'TASK-AL-2', only: ['TASK-AL-1'], query: '' }
    const next = act(view, { type: 'project', name: 'Beta' })
    expect(next).toEqual({ project: 'Beta', selected: null, focus: null, only: null, query: '' })
    const kept = act({ ...INITIAL_VIEW, selected: 'TASK-BE-2', focus: 'ref:TASK-BE-1' }, { type: 'project', name: 'Beta' })
    expect(kept.selected).toBe('TASK-BE-2')
    expect(kept.focus).toBe('ref:TASK-BE-1')
  })

  it('show-tasks on a grouped question narrows the list to its tasks and selects the first', () => {
    const grouped = act(INITIAL_VIEW, { type: 'show-tasks', questionId: 'ref:TASK-BE-1' })
    expect(grouped.only).toEqual(['TASK-BE-2', 'TASK-BE-1'])
    expect(grouped.selected).toBe('TASK-BE-2')
    expect(ids(visibleTasks(HOME, grouped))).toEqual(['BE-2', 'BE-1'])
    const single = act({ ...INITIAL_VIEW, only: ['TASK-BE-1'] }, { type: 'show-tasks', questionId: 'TASK-AL-2' })
    expect(single.only).toBeNull()
    expect(single.selected).toBe('TASK-AL-2')
    expect(act(grouped, { type: 'clear-only' }).only).toBeNull()
  })

  it('the focused question comes first and the others keep their order', () => {
    expect(visibleQuestions(HOME, INITIAL_VIEW).map((q) => q.id)).toEqual(['TASK-AL-2', 'ref:TASK-BE-1', 'TASK-BE-2x'])
    const focused = act(INITIAL_VIEW, { type: 'focus', questionId: 'TASK-BE-2x' })
    expect(visibleQuestions(HOME, focused).map((q) => q.id)).toEqual(['TASK-BE-2x', 'TASK-AL-2', 'ref:TASK-BE-1'])
    expect(visibleQuestions(HOME, { ...focused, project: 'Alpha' }).map((q) => q.id)).toEqual(['TASK-AL-2'])
  })

  it('search matches id, short id and title without case', () => {
    const q = (text: string) => ids(visibleTasks(HOME, { ...INITIAL_VIEW, query: text }))
    expect(q('task-al-2')).toEqual(['AL-2'])
    expect(q('be-')).toEqual(['BE-2', 'BE-4', 'BE-1', 'BE-3'])
    expect(q('PICK a')).toEqual(['BE-2'])
    expect(q('nothing like this')).toEqual([])
  })

  it('Enter selects the first match, Escape clears', () => {
    const typed = act(INITIAL_VIEW, { type: 'query', text: 'build' })
    const entered = act(typed, { type: 'enter' })
    expect(entered.selected).toBe('TASK-AL-1')
    expect(act(entered, { type: 'escape' }).query).toBe('')
    expect(act(act(INITIAL_VIEW, { type: 'query', text: 'zzz' }), { type: 'enter' }).selected).toBeNull()
  })

  it('pressing the selected task again clears the selection; pressing another one moves it', () => {
    const on = act(INITIAL_VIEW, { type: 'toggle', taskId: 'TASK-AL-1' })
    expect(on.selected).toBe('TASK-AL-1')
    expect(act(on, { type: 'toggle', taskId: 'TASK-BE-2' }).selected).toBe('TASK-BE-2')
    expect(act(on, { type: 'toggle', taskId: 'TASK-AL-1' }).selected).toBeNull()
  })

  it('clear-selected drops the selection and nothing else', () => {
    const view: HomeView = { project: 'Alpha', selected: 'TASK-AL-1', focus: 'TASK-AL-2', only: ['TASK-AL-1'], query: 'x' }
    expect(act(view, { type: 'clear-selected' })).toEqual({ ...view, selected: null })
    expect(act(INITIAL_VIEW, { type: 'clear-selected' })).toEqual(INITIAL_VIEW)
  })

  it('select keeps a task that is already selected: a link to a task never hides its detail', () => {
    const on = act(INITIAL_VIEW, { type: 'select', taskId: 'TASK-AL-1' })
    expect(act(on, { type: 'select', taskId: 'TASK-AL-1' }).selected).toBe('TASK-AL-1')
  })

  it('a closed id is offered as a link, a miss says so', () => {
    const r = (text: string) => searchResult(HOME, { ...INITIAL_VIEW, query: text })
    expect(r('')).toEqual({ kind: 'idle' })
    expect(r('   ')).toEqual({ kind: 'idle' })
    expect(r('build')).toEqual({ kind: 'open', count: 2 })
    expect(r('al-3')).toEqual({ kind: 'closed', taskId: 'TASK-AL-3' })
    expect(r('TASK-al-3')).toEqual({ kind: 'closed', taskId: 'TASK-AL-3' })
    expect(r('al-30')).toEqual({ kind: 'missing' })
    expect(r('al-')).toEqual({ kind: 'open', count: 4 })
  })

  it('sync drops a selection and a focus that no longer exist', () => {
    const view: HomeView = { project: null, selected: 'TASK-GONE-1', focus: 'gone', only: ['TASK-AL-1', 'TASK-GONE-1'], query: 'x' }
    expect(act(view, { type: 'sync' })).toEqual({ project: null, selected: null, focus: null, only: ['TASK-AL-1'], query: 'x' })
    expect(act({ ...view, only: ['TASK-GONE-1'] }, { type: 'sync' }).only).toBeNull()
    const live: HomeView = { ...INITIAL_VIEW, selected: 'TASK-AL-1', focus: 'TASK-AL-2' }
    expect(act(live, { type: 'sync' })).toEqual(live)
  })

  it('groups list in the fixed order and empty groups are left out', () => {
    expect(LIST_ORDER).toEqual(['you', 'work', 'other', 'hold', 'quiet', 'close'])
    const view = act(INITIAL_VIEW, { type: 'project', name: 'Beta' })
    const groups = taskGroups(visibleTasks(HOME, view))
    expect(groups.map((g) => g.group)).toEqual(['you', 'work', 'quiet', 'close'])
    expect(ids(groups[0].tasks)).toEqual(['BE-2'])
    expect(taskGroups([])).toEqual([])
    expect(ids(visibleTasks(HOME, INITIAL_VIEW))).toEqual(['AL-2', 'BE-2', 'AL-1', 'BE-4', 'AL-5', 'AL-4', 'BE-1', 'BE-3'])
  })

  it('the group action selects the first task of that group and leaves an empty group alone', () => {
    expect(act(INITIAL_VIEW, { type: 'group', group: 'work' }).selected).toBe('TASK-AL-1')
    const view = act(INITIAL_VIEW, { type: 'project', name: 'Beta' })
    expect(act(view, { type: 'group', group: 'hold' })).toBe(view)
  })

  it('busiest group is the one with most tasks, or null for none', () => {
    expect(busiestGroup(HOME.counts)).toBe('you')
    expect(busiestGroup(EMPTY.counts)).toBeNull()
  })

  it('heat levels follow opened plus closed', () => {
    const days = [[0, 0], [1, 0], [1, 1], [2, 1], [3, 3], [4, 3], [10, 0]].map(([opened, closed], i) => ({ date: `2026-12-0${i + 1}`, opened, closed }))
    expect(heatCells(days).map((c) => c.level)).toEqual([0, 1, 2, 2, 3, 4, 4])
    expect(heatCells(days)[0]).toEqual({ date: '2026-12-01', opened: 0, closed: 0, level: 0 })
  })

  it('todayIn gives the office\'s date across midnight', () => {
    const now = new Date('2026-12-26T17:30:00Z')
    expect(todayIn('Asia/Bangkok', now)).toBe('2026-12-27')
    expect(todayIn('UTC', now)).toBe('2026-12-26')
  })

  it('todayIn never throws on an unknown zone and reads both sides of midnight', () => {
    expect(todayIn('Asia/Bangkok', new Date('2026-12-26T16:30:00Z'))).toBe('2026-12-26')
    expect(() => todayIn('Nowhere/Land', new Date('2026-12-26T17:30:00Z'))).not.toThrow()
    expect(todayIn('Nowhere/Land', new Date('2026-12-26T17:30:00Z'))).toBe('2026-12-26')
  })

  it('an open task that starts with the typed id wins over a closed id', () => {
    const withAl30: HomeResponse = { ...HOME, tasks: [...HOME.tasks, task('AL-30', 'Alpha', 'work', 'Thirty')], closedIds: ['TASK-AL-3'] }
    expect(searchResult(withAl30, { ...INITIAL_VIEW, query: 'al-3' })).toEqual({ kind: 'open', count: 1 })
  })

  it('heat level boundaries: 3 is level 2 and 4 is level 3', () => {
    const cells = heatCells([{ date: '2026-12-01', opened: 2, closed: 1 }, { date: '2026-12-02', opened: 2, closed: 2 }])
    expect(cells.map((c) => c.level)).toEqual([2, 3])
  })

  it('busiest group on a tie is the one first in LIST_ORDER', () => {
    const c = { you: { tasks: 0 }, work: { tasks: 2 }, other: { tasks: 0 }, hold: { tasks: 2 }, quiet: { tasks: 2 }, close: { tasks: 2 } }
    expect(busiestGroup(c)).toBe('work')
  })

  it('an empty office is a normal input for every function', () => {
    const view = INITIAL_VIEW
    const actions: HomeViewAction[] = [
      { type: 'project', name: 'Alpha' }, { type: 'select', taskId: 'x' }, { type: 'focus', questionId: 'x' },
      { type: 'show-tasks', questionId: 'x' }, { type: 'clear-only' }, { type: 'query', text: 'a' },
      { type: 'enter' }, { type: 'escape' }, { type: 'group', group: 'you' }, { type: 'sync' },
      { type: 'toggle', taskId: 'x' }, { type: 'clear-selected' },
    ]
    for (const a of actions) expect(() => reduceView(view, a, EMPTY)).not.toThrow()
    expect(visibleTasks(EMPTY, view)).toEqual([])
    expect(taskGroups([])).toEqual([])
    expect(visibleQuestions(EMPTY, view)).toEqual([])
    expect(Object.values(visibleCounts(EMPTY, { ...view, project: 'Alpha' })).every((g) => g.tasks === 0 && g.oldestDays === null)).toBe(true)
    expect(busiestGroup(visibleCounts(EMPTY, view))).toBeNull()
    expect(searchResult(EMPTY, { ...view, query: 'a' })).toEqual({ kind: 'missing' })
    expect(heatCells([])).toEqual([])
    expect(todayIn('Asia/Bangkok', new Date('2026-12-26T00:00:00Z'))).toBe('2026-12-26')
  })
})

describe('moveCell', () => {
  it('moves by day with up and down, by week with left and right, and stays inside the grid', () => {
    expect(moveCell(10, 'ArrowDown', 83)).toBe(11)
    expect(moveCell(10, 'ArrowUp', 83)).toBe(9)
    expect(moveCell(10, 'ArrowRight', 83)).toBe(17)
    expect(moveCell(10, 'ArrowLeft', 83)).toBe(3)
    expect(moveCell(2, 'ArrowLeft', 83)).toBe(2)
    expect(moveCell(80, 'ArrowRight', 83)).toBe(80)
    expect(moveCell(0, 'ArrowUp', 83)).toBe(0)
    expect(moveCell(82, 'ArrowDown', 83)).toBe(82)
    expect(moveCell(10, 'Home', 83)).toBe(0)
    expect(moveCell(10, 'End', 83)).toBe(82)
  })

  it('leaves every other key alone', () => {
    expect(moveCell(10, 'a', 83)).toBeNull()
    expect(moveCell(10, 'Tab', 83)).toBeNull()
    expect(moveCell(0, 'End', 0)).toBeNull()
  })
})

describe('what the centre and the list say when they are empty', () => {
  const base = (over: Partial<HomeResponse>): HomeResponse => ({ ...EMPTY, ...over })
  const open = base({ tasks: TASKS, openTotal: TASKS.length, counts: counts(TASKS), closedIds: ['TASK-AL-9'] })

  it('centreText: office empty first, then project empty, then the busiest group', () => {
    expect(centerText(EMPTY, INITIAL_VIEW)).toBe('ยังไม่มีงานใน office นี้ เปิดงานแรกได้จากเมนู เพิ่มเติม › สั่งงาน')
    expect(centerText(open, { ...INITIAL_VIEW, project: 'Gamma' })).toBe('โปรเจกต์นี้ไม่มีงานเปิด')
    expect(centerText(open, INITIAL_VIEW)).toBe('ไม่มีอะไรรอคุณ กลุ่มที่มีงานมากที่สุดคือ รอคุณ (2 งาน)')
    expect(centerText(open, { ...INITIAL_VIEW, project: 'Beta' })).toBe('ไม่มีอะไรรอคุณ กลุ่มที่มีงานมากที่สุดคือ รอคุณ (1 งาน)')
  })

  it('listEmptyText says "not found" only for a search that finds nothing at all', () => {
    expect(listEmptyText(open, INITIAL_VIEW)).toBeNull()
    expect(listEmptyText(open, { ...INITIAL_VIEW, query: 'zzz' })).toBe('ไม่เจองานที่ตรงกับคำค้น')
    expect(listEmptyText(open, { ...INITIAL_VIEW, query: 'AL-9' })).toBeNull()
    expect(listEmptyText(open, { ...INITIAL_VIEW, query: 'build' })).toBeNull()
  })

  it('countCards: six cards; the you card counts questions; loading and failed differ only in busy', () => {
    const withQ = { ...open, questions: [{ id: 'q', kind: 'general' as const, project: 'Alpha', taskIds: ['TASK-AL-2'], waitingDays: 1, text: null, detail: null, textFrom: null, grantTargets: [], due: null, alsoWaits: [] }] }
    const ready = countCards(withQ, INITIAL_VIEW, 'ready')
    expect(ready.map((c) => c.group)).toEqual(['you', 'work', 'other', 'close', 'hold', 'quiet'])
    expect(ready.find((c) => c.group === 'you')).toMatchObject({ value: 1, busy: false, label: 'เรื่องรอคุณ', sub: '2 งาน ค้างนานสุด 5 วัน' })
    expect(ready.find((c) => c.group === 'work')).toMatchObject({ value: 2, sub: 'ค้างนานสุด 7 วัน' })
    expect(countCards(withQ, { ...INITIAL_VIEW, project: 'Beta' }, 'ready').find((c) => c.group === 'work')!.value).toBe(1)
    const loading = countCards(null, INITIAL_VIEW, 'loading')
    expect(loading.every((c) => c.value === null && c.busy && c.sub === '')).toBe(true)
    const failed = countCards(null, INITIAL_VIEW, 'failed')
    expect(failed.every((c) => c.value === null && !c.busy && c.sub === '')).toBe(true)
  })
})
