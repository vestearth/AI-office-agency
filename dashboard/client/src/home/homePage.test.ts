// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeAgent, HomeGroup, HomeQuestion, HomeResponse, HomeTask } from '../../../shared/home'
import { HOME_GROUPS } from '../../../shared/home'
import App from '../App'
import { INSIGHTS_REFRESH_EVENT } from '../dashboardStream'
import { NAV_EVENT, navigateTo, type NavDetail } from '../navigation'
import {
  BUTTON, DAYS_LEGEND, EMPTY, LOAD, PAGE_LABEL, agentMoveText, attentionLine, closedHitText, dateText, dayCellText, reasonText,
} from './homeText'

type Call = { url: string; settled: boolean; resolve: (value: unknown) => void; reject: (error: unknown) => void }

const TZ = 'Asia/Bangkok'
let calls: Call[] = []
let root: Root | null = null
let el: HTMLDivElement | null = null

const homeCalls = (): Call[] => calls.filter((c) => c.url.split('?')[0] === '/api/home')

function task(n: string, project: string, group: HomeGroup, title: string, over: Partial<HomeTask> = {}): HomeTask {
  return {
    taskId: `TASK-${n}`, shortId: n, title, project, group, rule: 1, reason: { code: group === 'you' ? 'operator' : 'active' },
    idleDays: 2, unreadable: false, busy: false, answered: null, ...over,
  }
}

function question(taskId: string, project: string, text: string, waitingDays: number): HomeQuestion {
  return {
    id: taskId, kind: 'general', project, taskIds: [taskId], waitingDays, text, detail: null, textFrom: null,
    grantTargets: [], due: null, alsoWaits: [],
  }
}

function home(over: Partial<HomeResponse> = {}): HomeResponse {
  const tasks = over.tasks ?? []
  const counts = {} as HomeResponse['counts']
  for (const group of HOME_GROUPS) {
    const of = tasks.filter((t) => t.group === group)
    counts[group] = { tasks: of.length, oldestDays: of.length > 0 ? Math.max(...of.map((t) => t.idleDays ?? 0)) : null }
  }
  return {
    generatedAt: '2026-12-26T10:00:00Z', timezone: TZ, openTotal: tasks.length, counts, tasks, questions: [],
    projects: [], days: [], agents: [], coverage: { tasksWithOperator: 0, tasksTotal: tasks.length },
    attentionElsewhere: 0, closedIds: [], reachProblem: null, ...over,
  }
}

const AL1 = task('AL-1', 'Alpha', 'you', 'Answer the gate')
const AL2 = task('AL-2', 'Alpha', 'work', 'Build the list')
const AL3 = task('AL-3', 'Alpha', 'quiet', '', { unreadable: true, idleDays: null, reason: { code: 'quiet' } })
const BE1 = task('BE-1', 'Beta', 'you', 'Pick a provider')

function twoProjects(): HomeResponse {
  return home({
    tasks: [AL1, AL2, AL3, BE1],
    questions: [question('TASK-AL-1', 'Alpha', 'Which provider for Alpha?', 4), question('TASK-BE-1', 'Beta', 'Ship Beta now?', 2)],
    projects: [{ name: 'Alpha', prefixes: ['AL'], open: 3 }, { name: 'Beta', prefixes: ['BE'], open: 1 }],
    closedIds: ['TASK-AL-9'],
  })
}

function mount() {
  el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  act(() => { root?.render(createElement(App)) })
}

function unmount() {
  act(() => { root?.unmount() })
  el?.remove()
  root = null
  el = null
}

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function open(body: Partial<HomeResponse> | HomeResponse | null) {
  mount()
  await flush()
  if (body) homeCalls()[0].resolve(body)
  await flush()
}

const text = (selector: string): string => document.querySelector(selector)?.textContent ?? ''
const button = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label))
  if (!found) throw new Error(`no button with "${label}"`)
  return found
}
// A pointer press says how many presses it was (detail 1); a click made by Enter or Space says 0.
const press = (el: HTMLElement) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })
const youCount = (): string => text('.frame-count[data-group="you"] .frame-count-num')
const rowTitles = (): string[] => [...document.querySelectorAll('.home-row')].map((r) => r.textContent ?? '')

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  calls = []
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('dashboard_token', '')
  window.history.replaceState(null, '', window.location.pathname)
  vi.stubGlobal('EventSource', function () { return Object.assign(new EventTarget(), { close: vi.fn() }) })
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let resolvePromise!: (value: unknown) => void
    let rejectPromise!: (error: unknown) => void
    const done = new Promise((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject })
    const call: Call = {
      url, settled: false,
      resolve: (value) => { if (!call.settled) { call.settled = true; resolvePromise(value) } },
      reject: (error) => { if (!call.settled) { call.settled = true; rejectPromise(error) } },
    }
    init?.signal?.addEventListener('abort', () => call.reject(new DOMException('aborted', 'AbortError')))
    calls.push(call)
    return done.then((json) => new Response(JSON.stringify(json ?? null), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  })
})

afterEach(() => {
  if (root) unmount()
  vi.unstubAllGlobals()
})

describe('home page states', () => {
  it('while loading every area carries a busy marker and no number, row or question is drawn', async () => {
    await open(null)
    expect(document.querySelectorAll('.home-row, .home-ask, .home-q, .home-project, .home-cell')).toHaveLength(0)
    expect([...document.querySelectorAll('.frame-count-num')].every((n) => (n.textContent ?? '') === '')).toBe(true)
    for (const area of ['.frame-search', '.frame-projects', '.frame-days', '.frame-col-center', '.frame-tasks', '.frame-agents']) {
      expect(document.querySelector(`${area} [aria-busy="true"]`), area).not.toBeNull()
    }
  })

  it('a failed first load says so, with a retry that asks again, and the numbers are dashes', async () => {
    mount()
    await flush()
    homeCalls()[0].reject(new Error('down'))
    await flush()
    expect(text('.frame-col-center')).toContain(LOAD.failed)
    expect(text('.frame-col-center')).toContain('down')
    expect([...document.querySelectorAll('.frame-count-num')].map((n) => n.textContent)).toEqual(['\u2013', '\u2013', '\u2013', '\u2013'])
    expect(document.querySelector('.frame-home [aria-busy="true"]')).toBeNull()
    expect(homeCalls()).toHaveLength(1)
    act(() => { document.querySelector<HTMLButtonElement>('.frame-col-center button')!.click() })
    await flush()
    expect(homeCalls()).toHaveLength(2)
  })

  it('a failed reload keeps the old numbers and shows the stale notice with a retry; a good answer clears it', async () => {
    await open(twoProjects())
    expect(youCount()).toBe('2')
    expect(document.body.textContent).not.toContain(LOAD.stale)
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].reject(new Error('down'))
    await flush()
    expect(youCount()).toBe('2')
    expect(rowTitles().join(' ')).toContain('Answer the gate')
    expect(document.body.textContent).toContain(LOAD.stale)
    act(() => { button(BUTTON.retry).click() })
    await flush()
    expect(homeCalls()).toHaveLength(3)
    homeCalls()[2].resolve(twoProjects())
    await flush()
    expect(document.body.textContent).not.toContain(LOAD.stale)
  })

  it('an office with no tasks says how to open the first one', async () => {
    await open(home())
    expect(text('.frame-col-center')).toContain(EMPTY.office)
  })

  it('a project with no open task says so, but is still in the picker', async () => {
    await open(home({ tasks: [AL2], projects: [{ name: 'Alpha', prefixes: ['AL'], open: 1 }, { name: 'Beta', prefixes: ['BE'], open: 0 }] }))
    expect(text('.frame-col-center')).not.toContain(EMPTY.project)
    act(() => { button('Beta').click() })
    expect(text('.frame-col-center')).toContain(EMPTY.project)
    expect(rowTitles()).toEqual([])
    expect(button('Beta').getAttribute('aria-pressed')).toBe('true')
  })

  it('the reach problem and the attention line show above the content', async () => {
    await open({ ...twoProjects(), reachProblem: 'timeout', attentionElsewhere: 3 })
    const notice = document.querySelector('.home-notice')!.textContent ?? ''
    expect(notice).toContain(LOAD.reachTimeout)
    expect(notice).toContain(attentionLine(3))
    const seen: NavDetail[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent<NavDetail>).detail)
    window.addEventListener(NAV_EVENT, listener)
    act(() => { button(attentionLine(3)).click() })
    window.removeEventListener(NAV_EVENT, listener)
    expect(seen[0]).toMatchObject({ tab: 'command', panel: 'attention' })
  })
})

describe('home page fix round 1', () => {
  it('the notice shows only while the home page is open', async () => {
    await open({ ...twoProjects(), reachProblem: 'failed', attentionElsewhere: 2 })
    expect(document.querySelector('.home-notice')).not.toBeNull()
    act(() => { navigateTo('monitor') })
    await flush()
    expect(document.querySelector('.home-notice')).toBeNull()
  })

  it('swapping a queue row into the main card puts focus on the new question', async () => {
    await open(twoProjects())
    const row = button('Ship Beta now?')
    row.focus()
    act(() => { row.click() })
    expect(document.activeElement?.textContent).toBe('Ship Beta now?')
    expect(document.activeElement?.closest('.home-ask')).not.toBeNull()
  })

  it('"back to the task list" puts focus on the list heading', async () => {
    const q = { ...question('TASK-AL-1', 'Alpha', 'Two at once?', 4), taskIds: ['TASK-AL-1', 'TASK-AL-2'] }
    await open({ ...twoProjects(), questions: [q] })
    act(() => { button(BUTTON.showTasks).click() })
    expect(rowTitles()).toHaveLength(2)
    const back = button(PAGE_LABEL.backToAll)
    back.focus()
    act(() => { back.click() })
    expect(rowTitles()).toHaveLength(4)
    expect(document.activeElement?.textContent).toContain(PAGE_LABEL.tasks)
    expect(document.activeElement?.tagName).toBe('H2')
  })

  it('a new answer without the narrowed tasks drops the selection and the narrowing, and keeps the project filter', async () => {
    const q = { ...question('TASK-AL-1', 'Alpha', 'Two at once?', 4), taskIds: ['TASK-AL-1', 'TASK-AL-2'] }
    await open({ ...twoProjects(), questions: [q] })
    act(() => { button('Alpha').click() })
    act(() => { button(BUTTON.showTasks).click() })
    expect(rowTitles()).toHaveLength(2)
    expect(text('.home-detail')).toContain('Answer the gate')
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    const next = twoProjects()
    next.tasks = next.tasks.filter((t) => t.taskId !== 'TASK-AL-1' && t.taskId !== 'TASK-AL-2')
    next.questions = []
    homeCalls()[1].resolve(next)
    await flush()
    expect(document.querySelector('.home-detail')).toBeNull()
    expect(rowTitles()).toHaveLength(1)
    expect(rowTitles()[0]).toContain('AL-3')
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === PAGE_LABEL.backToAll)).toBe(false)
    expect(button('Alpha').getAttribute('aria-pressed')).toBe('true')
  })

  it('hovering or focusing a day cell shows its sentence, and leaving clears it', async () => {
    const days = Array.from({ length: 84 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, opened: i === 3 ? 2 : 0, closed: i === 3 ? 1 : 0 }))
    await open({ ...twoProjects(), days })
    const cell = document.querySelectorAll<HTMLElement>('.home-cell')[3]
    const sentence = dayCellText(dateText('2026-10-04', TZ), 2, 1)
    const shown = () => text('.home-days-text')
    expect(shown()).toBe('')
    act(() => { cell.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(shown()).toBe(sentence)
    act(() => { cell.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(shown()).toBe('')
    act(() => { cell.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })
    expect(shown()).toBe(sentence)
    act(() => { cell.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(shown()).toBe('')
  })
})

describe('home page pieces', () => {
  it('pressing a project filters the counts, the questions and the list together, and pressing again clears it', async () => {
    await open(twoProjects())
    expect(youCount()).toBe('2')
    expect(rowTitles()).toHaveLength(4)
    expect(text('.home-ask')).toContain('Which provider for Alpha?')
    act(() => { button('Beta').click() })
    expect(youCount()).toBe('1')
    expect(rowTitles()).toHaveLength(1)
    expect(rowTitles()[0]).toContain('Pick a provider')
    expect(text('.home-ask')).toContain('Ship Beta now?')
    expect(text('.frame-col-center')).not.toContain('Which provider for Alpha?')
    act(() => { button('Beta').click() })
    expect(youCount()).toBe('2')
    expect(rowTitles()).toHaveLength(4)
  })

  it('a queue row swaps the main question, and a count card selects the first task of its group', async () => {
    await open(twoProjects())
    act(() => { button('Ship Beta now?').click() })
    expect(text('.home-ask')).toContain('Ship Beta now?')
    act(() => { document.querySelector<HTMLButtonElement>('.frame-count[data-group="work"]')!.click() })
    expect(text('.home-detail')).toContain('Build the list')
  })

  it('a task row opens its detail, which links to the full task', async () => {
    await open(twoProjects())
    expect(document.querySelector('.home-detail')).toBeNull()
    act(() => { document.querySelectorAll<HTMLButtonElement>('.home-row')[0].click() })
    const detail = text('.home-detail')
    expect(detail).toContain('Answer the gate')
    expect(detail).toContain(PAGE_LABEL.waiting)
    const seen: NavDetail[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent<NavDetail>).detail)
    window.addEventListener(NAV_EVENT, listener)
    act(() => { document.querySelector<HTMLButtonElement>('.home-detail .home-btn')!.click() })
    window.removeEventListener(NAV_EVENT, listener)
    expect(seen[0]).toMatchObject({ tab: 'monitor', run: 'TASK-AL-1' })
  })

  it('pressing the selected row again hides its detail', async () => {
    await open(twoProjects())
    const row = document.querySelectorAll<HTMLButtonElement>('.home-row')[0]
    act(() => { row.click() })
    expect(row.getAttribute('aria-pressed')).toBe('true')
    expect(text('.home-detail')).toContain('Answer the gate')
    act(() => { row.click() })
    expect(document.querySelector('.home-detail')).toBeNull()
    expect(row.getAttribute('aria-pressed')).toBe('false')
  })

  it('the detail has a button that hides it and puts focus back on its row', async () => {
    await open(twoProjects())
    const row = document.querySelectorAll<HTMLButtonElement>('.home-row')[2]
    act(() => { row.click() })
    expect(text('.home-detail')).toContain('Build the list')
    const focus = vi.spyOn(row, 'focus')
    press(button(BUTTON.hideDetail))
    expect(document.querySelector('.home-detail')).toBeNull()
    expect(row.getAttribute('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(row)
    // The row may be far from where the reader is: a pointer press on the hide button must not move the page to it.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('hiding the detail from the keyboard lets the page follow the focus to its row', async () => {
    await open(twoProjects())
    const row = document.querySelectorAll<HTMLButtonElement>('.home-row')[2]
    act(() => { row.click() })
    const focus = vi.spyOn(row, 'focus')
    // Enter or Space on a button is a click with no pointer press behind it, as click() is.
    act(() => { button(BUTTON.hideDetail).click() })
    expect(document.querySelector('.home-detail')).toBeNull()
    expect(document.activeElement).toBe(row)
    expect(focus).toHaveBeenCalledWith({ preventScroll: false })
  })

  it('hiding the detail of a task the search has taken out of the list puts focus on the list heading', async () => {
    await open(twoProjects())
    act(() => { document.querySelectorAll<HTMLButtonElement>('.home-row')[0].click() })
    type(document.querySelector<HTMLInputElement>('.frame-search input')!, 'build')
    expect(rowTitles()).toHaveLength(1)
    expect(text('.home-detail')).toContain('Answer the gate')
    act(() => { button(BUTTON.hideDetail).click() })
    expect(document.querySelector('.home-detail')).toBeNull()
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toContain(PAGE_LABEL.tasks)
  })

  it('an open task in the AI strip that is already selected keeps its detail', async () => {
    const agents: HomeAgent[] = [{
      operator: 'claude', last30: { rows: 1, tasks: 1 },
      recent: [{ at: '2026-12-26T01:00:00Z', taskId: 'TASK-AL-2', title: 'Build the list', open: true, action: 'moved' }],
    }]
    await open({ ...twoProjects(), agents })
    const inLane = [...document.querySelectorAll<HTMLButtonElement>('.home-lane button')].find((b) => b.textContent === 'AL-2')!
    act(() => { inLane.click() })
    act(() => { inLane.click() })
    expect(text('.home-detail')).toContain('Build the list')
  })

  // A frame may pin the detail over the list (frame A does on a phone). happy-dom has no layout and
  // loads no frame CSS, so these tests pin the detail and hand in the boxes themselves.
  function pinDetail(): { dock: HTMLElement; scrollBy: ReturnType<typeof vi.fn> } {
    const dock = document.querySelector<HTMLElement>('.home-detail')!
    dock.style.position = 'sticky'
    dock.getBoundingClientRect = () => new DOMRect(0, 653, 390, 191)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    return { dock, scrollBy }
  }
  const at = (el: HTMLElement, top: number, bottom: number) => { el.getBoundingClientRect = () => new DOMRect(0, top, 390, bottom - top) }

  it('a row that takes focus behind a pinned detail is scrolled clear of it; the detail\'s own buttons are not', async () => {
    await open(twoProjects())
    const rows = document.querySelectorAll<HTMLButtonElement>('.home-row')
    act(() => { rows[0].click() })
    const { scrollBy } = pinDetail()
    at(rows[1], 593, 646)
    at(rows[2], 698, 751)
    act(() => { rows[1].focus() })
    expect(scrollBy).not.toHaveBeenCalled()
    act(() => { rows[2].focus() })
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith({ top: 98, behavior: 'instant' })
    const hide = button(BUTTON.hideDetail)
    at(hide, 798, 830)
    act(() => { hide.focus() })
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })

  it('a row chosen where the pinned detail then covers it is scrolled clear of it', async () => {
    await open(twoProjects())
    const rows = document.querySelectorAll<HTMLButtonElement>('.home-row')
    act(() => { rows[0].click() })
    const { scrollBy } = pinDetail()
    at(rows[2], 792, 844)
    at(rows[3], 900, 953)
    act(() => { rows[2].click() })
    expect(text('.home-detail')).toContain('Build the list')
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith({ top: 191, behavior: 'instant' })
    // A chosen row that is off the screen below the detail is not behind it: the page stays.
    act(() => { rows[3].click() })
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })

  it('a chosen row is scrolled clear once, not again each time the page draws', async () => {
    await open(twoProjects())
    const rows = document.querySelectorAll<HTMLButtonElement>('.home-row')
    act(() => { rows[0].click() })
    const { scrollBy } = pinDetail()
    at(rows[2], 792, 844)
    act(() => { rows[2].click() })
    expect(scrollBy).toHaveBeenCalledTimes(1)
    type(document.querySelector<HTMLInputElement>('.frame-search input')!, 'build')
    expect(rowTitles()).toHaveLength(1)
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })

  for (const [how, hide] of [['a pointer press', press], ['the keyboard', (el: HTMLElement) => act(() => { el.click() })]] as const) {
    it(`hiding a pinned detail with ${how} never scrolls its row clear of it: the detail is about to go`, async () => {
      await open(twoProjects())
      const row = document.querySelectorAll<HTMLButtonElement>('.home-row')[2]
      act(() => { row.click() })
      const { scrollBy } = pinDetail()
      at(row, 698, 751)
      hide(button(BUTTON.hideDetail))
      expect(document.querySelector('.home-detail')).toBeNull()
      expect(document.activeElement).toBe(row)
      expect(scrollBy).not.toHaveBeenCalled()
    })
  }

  it('after a hide, a row that takes focus behind a pinned detail is scrolled clear of it again', async () => {
    await open(twoProjects())
    const rows = document.querySelectorAll<HTMLButtonElement>('.home-row')
    act(() => { rows[0].click() })
    press(button(BUTTON.hideDetail))
    act(() => { rows[0].click() })
    const { scrollBy } = pinDetail()
    at(rows[2], 698, 751)
    act(() => { rows[2].focus() })
    expect(scrollBy).toHaveBeenCalledWith({ top: 98, behavior: 'instant' })
  })

  it('an unreadable task stays in the list with its sentence', async () => {
    await open(twoProjects())
    const row = rowTitles().find((r) => r.includes('AL-3'))
    expect(row).toContain(reasonText(AL3, TZ))
  })

  it('"/" moves focus to the search box, except while typing in another field', async () => {
    await open(twoProjects())
    const search = document.querySelector<HTMLInputElement>('input[type="search"], .frame-search input')!
    expect(search).not.toBeNull()
    act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })) })
    expect(document.activeElement).toBe(search)
    const other = document.createElement('input')
    document.body.appendChild(other)
    other.focus()
    act(() => { other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })) })
    expect(document.activeElement).toBe(other)
    other.remove()
  })

  it('searching filters the list; Enter selects the first match; Escape clears', async () => {
    await open(twoProjects())
    const search = document.querySelector<HTMLInputElement>('.frame-search input')!
    type(search, 'build')
    expect(rowTitles()).toHaveLength(1)
    act(() => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(text('.home-detail')).toContain('Build the list')
    act(() => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(search.value).toBe('')
    expect(rowTitles()).toHaveLength(4)
  })

  it('an unknown id says nothing was found, and a closed task id gives a link to it', async () => {
    await open(twoProjects())
    const search = document.querySelector<HTMLInputElement>('.frame-search input')!
    type(search, 'zzz')
    expect(document.body.textContent).toContain(EMPTY.search)
    type(search, 'AL-9')
    const link = button(closedHitText('TASK-AL-9'))
    expect(document.body.textContent).not.toContain(EMPTY.search)
    const seen: NavDetail[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent<NavDetail>).detail)
    window.addEventListener(NAV_EVENT, listener)
    act(() => { link.click() })
    window.removeEventListener(NAV_EVENT, listener)
    expect(seen[0]).toMatchObject({ tab: 'monitor', run: 'TASK-AL-9' })
  })

  it('the day grid has twelve weeks of cells with a legend, and a focused cell shows its date and numbers', async () => {
    const days = Array.from({ length: 84 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, opened: i === 3 ? 2 : 0, closed: i === 3 ? 1 : 0 }))
    await open({ ...twoProjects(), days })
    const cells = document.querySelectorAll<HTMLElement>('.home-cell')
    expect(cells).toHaveLength(84)
    expect(cells[3].getAttribute('data-level')).toBe('2')
    expect(text('.frame-days')).toContain(DAYS_LEGEND[4])
    expect(document.querySelectorAll('.home-cell[tabindex="0"]')).toHaveLength(1)
    act(() => { cells[3].focus() })
    expect(text('.frame-days')).toContain(dayCellText(dateText('2026-10-04', TZ), 2, 1))
  })

  it('the AI strip shows one lane per agent; an open task id selects it and a closed one goes to the monitor', async () => {
    const agents: HomeAgent[] = [{
      operator: 'claude', last30: { rows: 4, tasks: 2 },
      recent: [
        { at: '2026-12-26T01:00:00Z', taskId: 'TASK-AL-2', title: 'Build the list', open: true, action: 'moved' },
        { at: '2026-12-25T01:00:00Z', taskId: 'TASK-AL-9', title: 'Old one', open: false, action: 'closed' },
      ],
    }]
    await open({ ...twoProjects(), agents })
    expect(document.querySelectorAll('.home-lane')).toHaveLength(1)
    expect(text('.home-lane')).toContain(agentMoveText(agents[0].recent[0]))
    const inLane = (id: string) => [...document.querySelectorAll<HTMLButtonElement>('.home-lane button')].find((b) => b.textContent === id)!
    act(() => { inLane('AL-2').click() })
    expect(text('.home-detail')).toContain('Build the list')
    const seen: NavDetail[] = []
    const listener = (e: Event) => seen.push((e as CustomEvent<NavDetail>).detail)
    window.addEventListener(NAV_EVENT, listener)
    act(() => { inLane('AL-9').click() })
    window.removeEventListener(NAV_EVENT, listener)
    expect(seen[0]).toMatchObject({ tab: 'monitor', run: 'TASK-AL-9' })
  })
})
