// The home page's view state: what is filtered, selected and focused. Pure functions and one
// reducer, so the page holds no logic of its own. Nothing here writes to the office.
import type { HomeDay, HomeGroup, HomeQuestion, HomeResponse, HomeTask } from '../../../shared/home'
import { HOME_GROUPS } from '../../../shared/home'
import { COUNT_LABEL, EMPTY, countSub, noQuestionsText, shortId } from './homeText'
import type { FrameCount } from './frameContract'

export interface HomeView {
  project: string | null
  selected: string | null
  focus: string | null
  only: string[] | null
  query: string
}

export const INITIAL_VIEW: HomeView = { project: null, selected: null, focus: null, only: null, query: '' }

/** The order the task list shows its groups in. */
export const LIST_ORDER: readonly HomeGroup[] = ['you', 'work', 'other', 'hold', 'quiet', 'close']

export type HomeViewAction =
  | { type: 'project'; name: string } | { type: 'select'; taskId: string } | { type: 'focus'; questionId: string }
  | { type: 'show-tasks'; questionId: string } | { type: 'clear-only' } | { type: 'query'; text: string }
  | { type: 'enter' } | { type: 'escape' } | { type: 'group'; group: HomeGroup } | { type: 'sync' }
  | { type: 'toggle'; taskId: string } | { type: 'clear-selected' }

const matches = (task: HomeTask, needle: string): boolean =>
  task.taskId.toLowerCase().includes(needle) ||
  task.shortId.toLowerCase().includes(needle) ||
  task.title.toLowerCase().includes(needle)

export function visibleTasks(home: HomeResponse, view: HomeView): HomeTask[] {
  const needle = view.query.trim().toLowerCase()
  const only = view.only ? new Set(view.only) : null
  const shown = home.tasks.filter(
    (t) => (view.project === null || t.project === view.project) && (!only || only.has(t.taskId)) && (needle === '' || matches(t, needle)),
  )
  // Array.prototype.sort is stable: tasks of one group keep the API's order.
  return shown.slice().sort((a, b) => LIST_ORDER.indexOf(a.group) - LIST_ORDER.indexOf(b.group))
}

export function taskGroups(tasks: HomeTask[]): { group: HomeGroup; tasks: HomeTask[] }[] {
  return LIST_ORDER
    .map((group) => ({ group, tasks: tasks.filter((t) => t.group === group) }))
    .filter((g) => g.tasks.length > 0)
}

export function visibleQuestions(home: HomeResponse, view: HomeView): HomeQuestion[] {
  const shown = home.questions.filter((q) => view.project === null || q.project === view.project)
  const focused = shown.filter((q) => q.id === view.focus)
  return [...focused, ...shown.filter((q) => q.id !== view.focus)]
}

export function visibleCounts(home: HomeResponse, view: HomeView): Record<HomeGroup, { tasks: number; oldestDays: number | null }> {
  if (view.project === null) return home.counts
  const out = {} as Record<HomeGroup, { tasks: number; oldestDays: number | null }>
  for (const group of HOME_GROUPS) {
    const of = home.tasks.filter((t) => t.project === view.project && t.group === group)
    const idle = of.map((t) => t.idleDays).filter((d): d is number => d !== null)
    out[group] = { tasks: of.length, oldestDays: idle.length > 0 ? Math.max(...idle) : null }
  }
  return out
}

/** The group with the most tasks (the earlier one in LIST_ORDER on a tie); null when there are none. */
export function busiestGroup(counts: Record<HomeGroup, { tasks: number }>): HomeGroup | null {
  let best: HomeGroup | null = null
  for (const group of LIST_ORDER) {
    if (counts[group].tasks > 0 && (best === null || counts[group].tasks > counts[best].tasks)) best = group
  }
  return best
}

export type SearchResult = { kind: 'idle' } | { kind: 'open'; count: number } | { kind: 'closed'; taskId: string } | { kind: 'missing' }

export function searchResult(home: HomeResponse, view: HomeView): SearchResult {
  const needle = view.query.trim().toLowerCase()
  if (needle === '') return { kind: 'idle' }
  const open = visibleTasks(home, view).length
  if (open > 0) return { kind: 'open', count: open }
  const closed = home.closedIds.find((id) => id.toLowerCase() === needle || shortId(id).toLowerCase() === needle)
  return closed ? { kind: 'closed', taskId: closed } : { kind: 'missing' }
}

export function heatCells(days: HomeDay[]): { date: string; opened: number; closed: number; level: 0 | 1 | 2 | 3 | 4 }[] {
  return days.map((d) => {
    const n = d.opened + d.closed
    const level = n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4
    return { date: d.date, opened: d.opened, closed: d.closed, level }
  })
}

/** The cell a key moves to in the day grid (a column is a week, a row a weekday); null for a key the grid does not handle. */
export function moveCell(index: number, key: string, length: number): number | null {
  if (length <= 0) return null
  const last = length - 1
  const within = (n: number): number => (n < 0 || n > last ? index : n)
  switch (key) {
    case 'ArrowUp': return within(index - 1)
    case 'ArrowDown': return within(index + 1)
    case 'ArrowLeft': return within(index - 7)
    case 'ArrowRight': return within(index + 7)
    case 'Home': return 0
    case 'End': return last
    default: return null
  }
}

/** The calendar date (YYYY-MM-DD) in the office's time zone; the UTC date when the runtime does not know the zone. */
export function todayIn(timezone: string, now: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

/** Drops a selection or a focus that the shown tasks or questions no longer contain. */
function pruned(view: HomeView, home: HomeResponse): HomeView {
  const taskIds = new Set(visibleTasks(home, view).map((t) => t.taskId))
  const questionIds = new Set(visibleQuestions(home, view).map((q) => q.id))
  return {
    ...view,
    selected: view.selected !== null && taskIds.has(view.selected) ? view.selected : null,
    focus: view.focus !== null && questionIds.has(view.focus) ? view.focus : null,
  }
}

export function reduceView(view: HomeView, action: HomeViewAction, home: HomeResponse): HomeView {
  switch (action.type) {
    case 'project': {
      const project = view.project === action.name ? null : action.name
      return pruned({ ...view, project, only: null }, home)
    }
    case 'select': return { ...view, selected: action.taskId }
    // A task row is a toggle: pressing the selected one again hides its detail. A link to a task uses select and never hides it.
    case 'toggle': return { ...view, selected: view.selected === action.taskId ? null : action.taskId }
    case 'clear-selected': return { ...view, selected: null }
    case 'focus': return { ...view, focus: action.questionId }
    case 'show-tasks': {
      const question = home.questions.find((q) => q.id === action.questionId)
      if (!question || question.taskIds.length === 0) return view
      if (question.taskIds.length === 1) return { ...view, selected: question.taskIds[0], only: null }
      return { ...view, selected: question.taskIds[0], only: question.taskIds.slice() }
    }
    case 'clear-only': return { ...view, only: null }
    case 'query': return { ...view, query: action.text }
    case 'enter': {
      const first = visibleTasks(home, view)[0]
      return first ? { ...view, selected: first.taskId } : view
    }
    case 'escape': return { ...view, query: '' }
    case 'group': {
      const first = visibleTasks(home, view).find((t) => t.group === action.group)
      return first ? { ...view, selected: first.taskId } : view
    }
    case 'sync': {
      const known = new Set(home.tasks.map((t) => t.taskId))
      const questions = new Set(home.questions.map((q) => q.id))
      const only = view.only ? view.only.filter((id) => known.has(id)) : null
      return {
        ...view,
        selected: view.selected !== null && known.has(view.selected) ? view.selected : null,
        focus: view.focus !== null && questions.has(view.focus) ? view.focus : null,
        only: only && only.length > 0 ? only : null,
      }
    }
  }
}

/** The text the centre area shows when there is no question to ask. */
export function centerText(home: HomeResponse, view: HomeView): string {
  if (home.openTotal === 0) return EMPTY.office
  const shown = visibleCounts(home, view)
  if (HOME_GROUPS.every((g) => shown[g].tasks === 0)) return EMPTY.project
  const busiest = busiestGroup(shown)
  return noQuestionsText(busiest, busiest ? shown[busiest].tasks : 0)
}

/** What the task list says when it has no row: "not found" only when the search finds nothing at all (an open or a closed task). */
export function listEmptyText(home: HomeResponse, view: HomeView): string | null {
  return searchResult(home, view).kind === 'missing' ? EMPTY.search : null
}

/** The six count cards without their press handler. The you card counts questions, the others tasks. */
export function countCards(
  home: HomeResponse | null,
  view: HomeView,
  status: 'loading' | 'ready' | 'failed',
): Omit<FrameCount, 'onSelect'>[] {
  const shown = home ? visibleCounts(home, view) : null
  const questions = home ? visibleQuestions(home, view).length : null
  return HOME_GROUPS.map((group) => ({
    group,
    label: COUNT_LABEL[group],
    busy: status === 'loading',
    value: shown ? (group === 'you' ? questions : shown[group].tasks) : null,
    sub: shown ? countSub(group, shown[group].tasks, shown[group].oldestDays) : '',
  }))
}
