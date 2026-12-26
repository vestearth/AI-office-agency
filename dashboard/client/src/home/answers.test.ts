// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeGroup, HomeQuestion, HomeQuestionKind, HomeResponse, HomeTask } from '../../../shared/home'
import { HOME_GROUPS } from '../../../shared/home'
import App from '../App'
import { INSIGHTS_REFRESH_EVENT } from '../dashboardStream'
import { BUSY_NOTE, BUTTON, DECISION_NOT_APPLIED, DIALOG, DIALOG_CHANGED, DIALOG_CHANGED_TASK, CHANGED_WHILE_WAITING, LOAD, REVIEW_LOAD_FAILED, REVIEW_MISSING, confirmText, decisionText, errorText, questionText, resultText } from './homeText'
import { todayIn } from './homeState'
import { navigateTo } from '../navigation'

type Call = { url: string; method: string; body: unknown; settled: boolean; resolve: (value: unknown, status?: number) => void; reject: (error: unknown) => void }

const TZ = 'Asia/Bangkok'
let calls: Call[] = []
let root: Root | null = null
let el: HTMLDivElement | null = null
let baseline = 0

const homeCalls = (): Call[] => calls.filter((c) => c.url.split('?')[0] === '/api/home')
const posts = (): Call[] => calls.filter((c) => c.method === 'POST')
const callsTo = (url: string): Call[] => calls.filter((c) => c.url === url)

function task(n: string, project: string, group: HomeGroup, title: string, over: Partial<HomeTask> = {}): HomeTask {
  return {
    taskId: `TASK-${n}`, shortId: n, title, project, group, rule: 1, reason: { code: group === 'you' ? 'operator' : 'active' },
    idleDays: 2, unreadable: false, busy: false, answered: null, ...over,
  }
}

function question(kind: HomeQuestionKind, ids: string[], text: string, over: Partial<HomeQuestion> = {}): HomeQuestion {
  return {
    id: `TASK-${ids[0]}`, kind, project: 'Alpha', taskIds: ids.map((n) => `TASK-${n}`), waitingDays: 4, text, detail: null, textFrom: null,
    grantTargets: [], due: null, alsoWaits: [], ...over,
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
    projects: [{ name: 'Alpha', prefixes: ['AL'], open: tasks.length }], days: [], agents: [], coverage: { tasksWithOperator: 0, tasksTotal: tasks.length },
    attentionElsewhere: 0, closedIds: [], reachProblem: null, ...over,
  }
}

const AL1 = task('AL-1', 'Alpha', 'you', 'Answer the gate')
const AL2 = task('AL-2', 'Alpha', 'you', 'Pick the date')
const twoTasks = (over: Partial<HomeResponse> = {}): HomeResponse =>
  home({ tasks: [AL1, AL2], questions: [question('general', ['AL-1', 'AL-2'], 'Ship Alpha now?')], ...over })

const today = todayIn(TZ, new Date())
const plusDays = (n: number): string => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

function mount() {
  el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  act(() => { root?.render(createElement(App)) })
}

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function open(body: HomeResponse) {
  mount()
  await flush()
  homeCalls()[0].resolve(body)
  await flush()
  baseline = calls.length
}

const exact = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === label)
  if (!found) throw new Error(`no button "${label}"`)
  return found
}
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"]')
const confirmButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.home-dialog-confirm')!
const click = (b: HTMLElement) => { act(() => { b.click() }) }
const rowButtons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.home-row')]

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const field = (type_: 'text' | 'date'): HTMLInputElement => dialog()!.querySelector<HTMLInputElement>(type_ === 'date' ? 'input[type="date"]' : 'input:not([type="date"])')!

function key(name: string) {
  act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })
}

/** The one rule of this page: the only writes are the four home routes (and the old dialogs' own, in the two tests that open them). */
function expectOnlyHomeWrites() {
  for (const call of posts()) expect(call.url.startsWith('/api/home/'), call.url).toBe(true)
}

beforeEach(() => {
  calls = []
  baseline = 0
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('dashboard_token', '')
  window.history.replaceState(null, '', window.location.pathname)
  vi.stubGlobal('EventSource', function () { return Object.assign(new EventTarget(), { close: vi.fn() }) })
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let resolvePromise!: (value: { json: unknown; status: number }) => void
    let rejectPromise!: (error: unknown) => void
    const done = new Promise<{ json: unknown; status: number }>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject })
    const call: Call = {
      url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, settled: false,
      resolve: (value, status = 200) => { if (!call.settled) { call.settled = true; resolvePromise({ json: value, status }) } },
      reject: (error) => { if (!call.settled) { call.settled = true; rejectPromise(error) } },
    }
    init?.signal?.addEventListener('abort', () => call.reject(new DOMException('aborted', 'AbortError')))
    calls.push(call)
    return done.then(({ json, status }) => new Response(JSON.stringify(json ?? null), { status, headers: { 'Content-Type': 'application/json' } }))
  })
})

afterEach(() => {
  const seen = calls.slice(baseline)
  if (root) act(() => { root?.unmount() })
  el?.remove()
  root = null
  el = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  // Once the page is up, nothing it does touches a launch route (the old pages' own first reads happen before).
  expect(seen.filter((c) => c.url.startsWith('/api/launch')), 'nothing here starts an AI run or reads the launch routes').toEqual([])
})

describe('answering a question', () => {
  it('pressing yes opens a dialog naming both tasks, and nothing is sent before confirm', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    const box = dialog()!
    expect(box.getAttribute('aria-modal')).toBe('true')
    const name = document.getElementById(box.getAttribute('aria-labelledby')!)?.textContent
    expect(name).toBe(DIALOG.title.yes)
    expect(box.textContent).toContain(confirmText('yes', ['AL-1', 'AL-2'], { timeZone: TZ }))
    expect(box.textContent).toContain('AL-1, AL-2')
    expect(posts()).toEqual([])
    expect(homeCalls()).toHaveLength(1)
    expectOnlyHomeWrites()
  })

  it('confirm sends one POST, the button is disabled while it is pending and a second press sends nothing', async () => {
    await open(twoTasks())
    const youBefore = document.querySelector('.frame-count[data-group="you"] .frame-count-num')?.textContent
    click(exact(BUTTON.yes))
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].url).toBe('/api/home/answer')
    expect(posts()[0].body).toEqual({ questionId: 'TASK-AL-1', answer: 'yes', taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Ship Alpha now?' })
    expect(confirmButton().disabled).toBe(true)
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    // Nothing on screen moved yet: the question and the count are still there.
    expect(document.querySelector('.home-ask h2')?.textContent).toBe('Ship Alpha now?')
    expect(document.querySelector('.frame-count[data-group="you"] .frame-count-num')?.textContent).toBe(youBefore)
    expect(homeCalls()).toHaveLength(1)

    const results = { results: [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }, { taskId: 'TASK-AL-2', outcome: 'done', detail: null }] }
    posts()[0].resolve(results)
    await flush()
    expect(dialog()).toBeNull()
    expect(document.querySelector('.toast')?.textContent).toBe(resultText({ results: results.results as never }, (id) => id.replace('TASK-', '')).text)
    expect(homeCalls()).toHaveLength(2)
    expect(homeCalls()[1].url).toBe('/api/home')
    expectOnlyHomeWrites()
  })

  it('a request that does not reach the server keeps the dialog open with the reason and does not reload', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    posts()[0].reject(new TypeError('Failed to fetch'))
    await flush()
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('network'))
    expect(confirmButton().disabled).toBe(false)
    expect(homeCalls()).toHaveLength(1)
  })

  it('a bad_date answer keeps the dialog open with its sentence and sends no reload', async () => {
    await open(twoTasks())
    click(exact(BUTTON.notYet))
    type(field('date'), plusDays(3))
    click(confirmButton())
    expect(posts()[0].body).toEqual({ questionId: 'TASK-AL-1', answer: 'not_yet', reason: BUTTON.notYet, until: plusDays(3), taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Ship Alpha now?' })
    posts()[0].resolve({ code: 'bad_date', error: 'until is before today' }, 400)
    await flush()
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('bad_date'))
    expect(homeCalls()).toHaveLength(1)
  })

  it('a question that is gone closes the dialog, says so and reloads', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    posts()[0].resolve({ code: 'gone', error: 'This question is no longer open' }, 409)
    await flush()
    expect(dialog()).toBeNull()
    expect(document.querySelector('.toast')?.textContent).toBe(errorText('gone'))
    expect(homeCalls()).toHaveLength(2)
  })

  it('an answer the server refuses because the question changed closes the dialog, says so and reloads', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    // The page is on old data: the server holds a third task by now, and compares with what this body says was shown.
    expect(posts()[0].body).toMatchObject({ taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Ship Alpha now?' })
    posts()[0].resolve({ code: 'gone', error: 'This question is not what the dialog showed' }, 409)
    await flush()
    expect(dialog()).toBeNull()
    expect(document.querySelector('.toast')?.textContent).toBe(errorText('gone'))
    expect(homeCalls()).toHaveLength(2)
    const AL3 = task('AL-3', 'Alpha', 'you', 'Third')
    homeCalls()[1].resolve(home({ tasks: [AL1, AL2, AL3], questions: [question('general', ['AL-1', 'AL-2', 'AL-3'], 'Ship Alpha now?')] }))
    await flush()
    click(exact(BUTTON.yes))
    expect(dialog()!.textContent).toContain('AL-1, AL-2, AL-3')
    expect(posts()).toHaveLength(1)
    expectOnlyHomeWrites()
  })

  it('Esc and cancel close without sending, focus goes in on open and back to the pressed button', async () => {
    await open(twoTasks())
    const yes = exact(BUTTON.yes)
    yes.focus()
    click(yes)
    expect(dialog()!.contains(document.activeElement)).toBe(true)
    key('Escape')
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(yes)
    click(yes)
    expect(dialog()).not.toBeNull()
    click(exact(BUTTON.cancel))
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(yes)
    expect(posts()).toEqual([])
  })

  it('Tab stays inside the dialog', async () => {
    await open(twoTasks())
    click(exact(BUTTON.notYet))
    const items = [...dialog()!.querySelectorAll<HTMLElement>('input, button')]
    items[items.length - 1].focus()
    key('Tab')
    expect(document.activeElement).toBe(items[0])
    items[0].focus()
    act(() => { items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })) })
    expect(document.activeElement).toBe(items[items.length - 1])
  })

  it('when the pressed button is gone after the reload, focus goes to the question heading', async () => {
    await open(twoTasks({ questions: [question('general', ['AL-1', 'AL-2'], 'Ship Alpha now?'), question('prod_round_no_train', ['AL-2'], 'Wait for a train', { id: 'ref:AL-9' })] }))
    const yes = exact(BUTTON.yes)
    yes.focus()
    click(yes)
    click(confirmButton())
    posts()[0].resolve({ code: 'gone', error: 'x' }, 409)
    await flush()
    homeCalls()[1].resolve(twoTasks({ questions: [question('prod_round_no_train', ['AL-2'], 'Wait for a train', { id: 'ref:AL-9' })] }))
    await flush()
    expect(document.body.contains(yes)).toBe(false)
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toBe('Wait for a train')
  })
})

describe('when an answer is not possible', () => {
  it('a busy task disables the answers and says why, while "show tasks" still works', async () => {
    await open(home({
      tasks: [AL1, { ...AL2, busy: true }],
      questions: [question('general', ['AL-1', 'AL-2'], 'Ship Alpha now?')],
    }))
    expect(exact(BUTTON.yes).disabled).toBe(true)
    expect(exact(BUTTON.notYet).disabled).toBe(true)
    expect(document.querySelector('.home-ask')?.textContent).toContain(BUSY_NOTE)
    const showTasks = exact(BUTTON.showTasks)
    expect(showTasks.disabled).toBe(false)
    click(showTasks)
    expect(rowButtons()).toHaveLength(2)
    expect(posts()).toEqual([])
  })

  it('stale data disables the answers until a reload succeeds', async () => {
    await open(twoTasks())
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].reject(new Error('down'))
    await flush()
    expect(exact(BUTTON.yes).disabled).toBe(true)
    expect(exact(BUTTON.notYet).disabled).toBe(true)
    expect(document.querySelector('.home-ask .home-answer-note')?.textContent).toBe(LOAD.stale)
    click(exact(BUTTON.yes))
    expect(dialog()).toBeNull()
    click(exact(BUTTON.retry))
    await flush()
    homeCalls()[2].resolve(twoTasks())
    await flush()
    expect(exact(BUTTON.yes).disabled).toBe(false)
  })

  it('a prod round without a train has no answer button and shows its note', async () => {
    const q = question('prod_round_no_train', ['AL-1', 'AL-2'], 'x', { text: null, id: 'prod:Alpha' })
    await open(home({ tasks: [AL1, AL2], questions: [q] }))
    const buttons = [...document.querySelectorAll('.home-ask button')].map((b) => b.textContent)
    expect(buttons).toEqual([BUTTON.showTasks])
    const sentence = questionText(q, [AL1, AL2]).text
    expect(sentence).toContain('Alpha')
    expect(document.querySelector('.home-ask h2')?.textContent).toBe(sentence)
    expect(document.querySelector('.home-ask .home-answer-note')).toBeNull()
    expect((document.querySelector('.home-ask')?.textContent ?? '').split(sentence)).toHaveLength(2)
  })

  it('a recorded question keeps the composed note under its own heading', async () => {
    const q = question('prod_round_no_train', ['AL-1', 'AL-2'], 'Recorded words', { id: 'prod:Alpha' })
    await open(home({ tasks: [AL1, AL2], questions: [q] }))
    expect(document.querySelector('.home-ask h2')?.textContent).toBe('Recorded words')
    expect(document.querySelector('.home-ask .home-answer-note')?.textContent).toBe(questionText({ ...q, text: null }, [AL1, AL2]).text)
  })
})

describe('"not yet" asks for a reason and a real date', () => {
  it('needs a reason, rejects yesterday before sending and sends the trimmed fields', async () => {
    await open(twoTasks())
    click(exact(BUTTON.notYet))
    expect(field('text').value).toBe(BUTTON.notYet)
    type(field('text'), '   ')
    expect(confirmButton().disabled).toBe(true)
    type(field('text'), ' waiting for Dana ')
    expect(confirmButton().disabled).toBe(false)
    type(field('date'), plusDays(-1))
    expect(confirmButton().disabled).toBe(true)
    expect(dialog()!.textContent).toContain(errorText('bad_date'))
    click(confirmButton())
    expect(posts()).toEqual([])
    type(field('date'), plusDays(7))
    expect(dialog()!.textContent).toContain(confirmText('not_yet', ['AL-1', 'AL-2'], { until: plusDays(7), timeZone: TZ }))
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body).toEqual({ questionId: 'TASK-AL-1', answer: 'not_yet', reason: 'waiting for Dana', until: plusDays(7), taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Ship Alpha now?' })
  })

  it('a due check offers continue and a dated postpone', async () => {
    await open(home({ tasks: [AL1], questions: [question('check_due', ['AL-1'], 'Look at it again?')] }))
    click(exact(BUTTON.later))
    expect(confirmButton().disabled).toBe(true)
    type(field('date'), plusDays(2))
    click(confirmButton())
    expect(posts()[0].body).toEqual({ questionId: 'TASK-AL-1', answer: 'later', until: plusDays(2), taskIds: ['TASK-AL-1'], text: 'Look at it again?' })
    posts()[0].resolve({ results: [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }] })
    await flush()
    click(exact(BUTTON.continue))
    click(confirmButton())
    expect(posts()[1].body).toEqual({ questionId: 'TASK-AL-1', answer: 'continue', taskIds: ['TASK-AL-1'], text: 'Look at it again?' })
    expectOnlyHomeWrites()
  })
})

describe('hold and release', () => {
  it('hold from a task detail needs a reason and posts to the hold route', async () => {
    await open(twoTasks())
    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    expect(dialog()!.textContent).toContain(confirmText('hold', ['AL-1'], { timeZone: TZ }))
    expect(field('text').value).toBe('')
    expect(confirmButton().disabled).toBe(true)
    type(field('text'), 'wait for Dana')
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].url).toBe('/api/home/tasks/TASK-AL-1/hold')
    expect(posts()[0].body).toEqual({ reason: 'wait for Dana' })
    posts()[0].resolve({ results: [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }] })
    await flush()
    expect(dialog()).toBeNull()
    expect(homeCalls()).toHaveLength(2)
    expectOnlyHomeWrites()
  })

  it('release from a held task posts to the release route', async () => {
    const held = task('AL-3', 'Alpha', 'hold', 'Held for now', { hold: { reason: 'wait', by: 'Dana', at: '2026-12-20T00:00:00Z' }, reason: { code: 'hold' } })
    await open(home({ tasks: [held] }))
    click(rowButtons()[0])
    expect([...document.querySelectorAll('.home-detail button')].map((b) => b.textContent)).toContain(BUTTON.release)
    click(exact(BUTTON.release))
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].url).toBe('/api/home/tasks/TASK-AL-3/release')
    expect(posts()[0].method).toBe('POST')
    expect(posts()[0].body).toEqual({})
    posts()[0].resolve({ results: [{ taskId: 'TASK-AL-3', outcome: 'done', detail: null }] })
    await flush()
    expect(dialog()).toBeNull()
    expect(homeCalls()).toHaveLength(2)
    expectOnlyHomeWrites()
  })

  it('a busy task cannot be held, and stale data says why', async () => {
    await open(home({ tasks: [{ ...AL1, busy: true }] }))
    click(rowButtons()[0])
    expect(exact(BUTTON.hold).disabled).toBe(true)
    expect(document.querySelector('.home-detail')?.textContent).toContain(BUSY_NOTE)
  })
})

describe('the buttons that reuse an old dialog', () => {
  it('"grant" opens the grant dialog of that task, and finishing it reloads', async () => {
    const q = question('grant', ['AL-1'], 'Grant Alpha?', { grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g1', action: 'deploy', pendingReason: null }] })
    await open(home({ tasks: [AL1], questions: [q] }))
    click(exact(BUTTON.grant))
    expect(dialog()!.getAttribute('aria-label')).toBe('Record a grant for TASK-AL-1')
    callsTo('/api/authorizations/TASK-AL-1')[0].resolve({
      taskId: 'TASK-AL-1', awaiting: [{ gate: 'g1', action: 'deploy' }], problem: null, grantor: { actor: 'Dana', prefix: 'AL', problem: null },
    })
    await flush()
    type(dialog()!.querySelector<HTMLInputElement>('#grant-scope')!, 'the Alpha release')
    type(dialog()!.querySelector<HTMLInputElement>('#grant-reason')!, 'approved by Dana')
    click(exact('Record grant'))
    const grant = posts().find((c) => c.url === '/api/authorizations/TASK-AL-1/grant')!
    expect(grant).toBeDefined()
    grant.resolve({ id: 'G1', action: 'deploy', actor: 'Dana', expiresAt: null }, 201)
    await flush()
    expect(dialog()).toBeNull()
    expect(homeCalls()).toHaveLength(2)
    expect(posts().filter((c) => c.url.startsWith('/api/home/'))).toEqual([])
  })

  it('"decide the review" opens the decision panel of that task, and a decision applies and reloads', async () => {
    const q = question('review', ['AL-1'], 'Review is ready')
    await open(home({ tasks: [AL1], questions: [q] }))
    click(exact(BUTTON.review))
    await flush()
    const summary = {
      taskId: 'TASK-AL-1', title: 'Answer the gate', phase: 'review', verdict: null, inReviewQueue: true, verdictNeedsAttention: false, needsReview: true,
      requiresAction: true, actionKind: null, actionReason: null, recommendedAction: null, decisionPending: false, statusUpdatedAt: null,
      lastReviewedAt: null, confidence: null, issueCounts: { error: 0, warning: 0, suggestion: 0 }, riskLevel: 'none', latestDecision: null, idle: null,
      lastTransition: null, debugRounds: 0, debugEntry: null, waitsOn: [], isReleaseTrain: false,
    }
    const reviewCalls = callsTo('/api/review')
    reviewCalls[reviewCalls.length - 1].resolve({ generatedAt: 'x', total: 1, needsReviewCount: 1, actionCount: 1, actionCounts: {}, reviews: [summary] })
    await flush()
    expect(dialog()!.textContent).toContain('TASK-AL-1')
    click(document.querySelector<HTMLButtonElement>('.decision-button[data-action="approve"]')!)
    click([...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').startsWith('Confirm'))!)
    const recorded = posts().find((c) => c.url === '/api/decisions/TASK-AL-1')!
    recorded.resolve({}, 201)
    await flush()
    const apply = posts().find((c) => c.url === '/api/home/tasks/TASK-AL-1/apply-decision')!
    expect(apply).toBeDefined()
    apply.resolve({ outcome: 'applied', decision: 'approve', phase: 'done', gates: [], detail: null })
    await flush()
    expect(homeCalls()).toHaveLength(2)
    expect(document.body.textContent).toContain('AL-1')
    expect([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')).toContain('AL-1')
  })
})

const done = (...ids: string[]) => ({ results: ids.map((id) => ({ taskId: `TASK-${id}`, outcome: 'done', detail: null })) })
const shortOfId = (id: string) => id.replace('TASK-', '')
async function answerYes(body: HomeResponse = twoTasks()) {
  await open(body)
  click(exact(BUTTON.yes))
  click(confirmButton())
}
const toastText = (): string => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')

describe('fix round 1: a dialog stays true to the live page', () => {
  it('a member that becomes busy behind the dialog turns confirm off and says why; nothing is sent', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(twoTasks({ tasks: [AL1, { ...AL2, busy: true }] }))
    await flush()
    expect(dialog()).not.toBeNull()
    expect(confirmButton().disabled).toBe(true)
    expect(dialog()!.textContent).toContain(BUSY_NOTE)
    click(confirmButton())
    expect(posts()).toEqual([])
  })

  it('a failed reload behind the dialog turns confirm off with the stale reason', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    expect(confirmButton().disabled).toBe(false)
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].reject(new Error('down'))
    await flush()
    expect(confirmButton().disabled).toBe(true)
    expect(dialog()!.textContent).toContain(LOAD.stale)
    click(confirmButton())
    expect(posts()).toEqual([])
  })

  it('a question that gains a task closes the dialog with the changed sentence and sends nothing', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    const AL3 = task('AL-3', 'Alpha', 'you', 'Third')
    homeCalls()[1].resolve(home({ tasks: [AL1, AL2, AL3], questions: [question('general', ['AL-1', 'AL-2', 'AL-3'], 'Ship Alpha now?')] }))
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toContain(DIALOG_CHANGED)
    expect(posts()).toEqual([])
  })

  it('a question that disappears, or a hold that flips, closes the dialog too', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(twoTasks({ questions: [] }))
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toContain(DIALOG_CHANGED)

    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    expect(dialog()).not.toBeNull()
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    const held = { ...AL1, group: 'hold' as const, hold: { reason: 'x', by: 'Dana', at: '2026-12-20T00:00:00Z' } }
    homeCalls()[2].resolve(twoTasks({ tasks: [held, AL2], questions: [] }))
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toContain(DIALOG_CHANGED_TASK)
    expect(posts()).toEqual([])
  })

  it('a request that is pending decides for itself: the changed sentence does not close the dialog then', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(twoTasks({ questions: [] }))
    await flush()
    expect(dialog()).not.toBeNull()
    posts()[0].resolve(done('AL-1', 'AL-2'))
    await flush()
    expect(dialog()).toBeNull()
  })
})

describe('fix round 1: the server answers badly', () => {
  it('a 200 that is not a result list leaves a dialog that can be used again', async () => {
    await answerYes()
    posts()[0].resolve({})
    await flush()
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('network'))
    expect(confirmButton().disabled).toBe(false)
    expect(exact(BUTTON.cancel).disabled).toBe(false)
    expect(homeCalls()).toHaveLength(1)
    key('Escape')
    expect(dialog()).toBeNull()
  })

  it('a result list with an unknown outcome is not a readable answer either', async () => {
    await answerYes()
    posts()[0].resolve({ results: [{ taskId: 'TASK-AL-1', outcome: 'maybe', detail: null }] })
    await flush()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('network'))
    expect(confirmButton().disabled).toBe(false)
  })

  it.each([
    ['refused', [{ taskId: 'TASK-AL-1', outcome: 'refused', detail: null }, { taskId: 'TASK-AL-2', outcome: 'refused', detail: null }]],
    ['busy', [{ taskId: 'TASK-AL-1', outcome: 'busy', detail: null }, { taskId: 'TASK-AL-2', outcome: 'busy', detail: null }]],
    ['failed', [{ taskId: 'TASK-AL-1', outcome: 'failed', detail: 'hold set; check date not set: boom' }, { taskId: 'TASK-AL-2', outcome: 'failed', detail: null }]],
    ['mixed', [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }, { taskId: 'TASK-AL-2', outcome: 'failed', detail: 'it broke' }]],
  ])('a 200 with %s results shows its own sentence, closes and reloads', async (_name, results) => {
    await answerYes()
    posts()[0].resolve({ results })
    await flush()
    const expected = resultText({ results: results as never }, shortOfId)
    expect(dialog()).toBeNull()
    expect(toastText()).toBe(expected.raw ? `${expected.text} "${expected.raw}"` : expected.text)
    expect(homeCalls()).toHaveLength(2)
    if (_name === 'failed') expect(toastText()).not.toContain('ไม่มีงานที่ถูกบันทึกในรอบนี้')
  })
})

describe('fix round 1: pressing and closing', () => {
  it('two clicks in the same tick send one request', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    const b = confirmButton()
    act(() => { b.click(); b.click() })
    expect(posts()).toHaveLength(1)
  })

  it('Esc and the backdrop do nothing while the request is pending', async () => {
    await answerYes()
    key('Escape')
    expect(dialog()).not.toBeNull()
    act(() => { document.querySelector<HTMLElement>('.dialog-backdrop')!.click() })
    expect(dialog()).not.toBeNull()
    expect(exact(BUTTON.cancel).disabled).toBe(true)
  })

  it('focus starts on the dialog itself for a confirm and on the reason field otherwise, never on a button', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    expect(document.activeElement).toBe(dialog())
    expect(document.activeElement?.tagName).not.toBe('BUTTON')
    key('Escape')
    click(exact(BUTTON.notYet))
    expect(document.activeElement).toBe(field('text'))
  })

  it('a field error is tied to its field and announced', async () => {
    await open(twoTasks())
    click(exact(BUTTON.notYet))
    type(field('text'), '')
    const input = field('text')
    const alert = dialog()!.querySelector('[role="alert"]')!
    expect(alert.textContent).toBe(errorText('bad_reason'))
    expect(input.getAttribute('aria-describedby')).toBe(alert.id)
    type(field('date'), plusDays(-1))
    const dateAlert = [...dialog()!.querySelectorAll('[role="alert"]')].find((a) => a.textContent === errorText('bad_date'))!
    expect(field('date').getAttribute('aria-describedby')).toBe(dateAlert.id)
  })
})

describe('fix round 1: focus after an answer', () => {
  const two = (): HomeResponse => home({
    tasks: [AL1, AL2, task('AL-3', 'Alpha', 'you', 'Third')],
    questions: [question('general', ['AL-1'], 'First?'), question('general', ['AL-3'], 'Second?')],
  })

  it('the next question\'s own answer button does not receive the focus', async () => {
    await open(two())
    const yes = exact(BUTTON.yes)
    yes.focus()
    click(yes)
    click(confirmButton())
    posts()[0].resolve(done('AL-1'))
    await flush()
    homeCalls()[1].resolve(home({ tasks: [AL2, task('AL-3', 'Alpha', 'you', 'Third')], questions: [question('general', ['AL-3'], 'Second?')] }))
    await flush()
    expect(document.body.contains(yes)).toBe(false)
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toBe('Second?')
  })

  it('a cancelled dialog leaves nothing behind: a later refresh does not pull focus out of the search box', async () => {
    await open(two())
    click(exact(BUTTON.yes))
    click(exact(BUTTON.cancel))
    const search = document.querySelector<HTMLInputElement>('.frame-search input')!
    search.focus()
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    // The next question has no answer buttons, so the pressed "yes" is gone after this reload.
    homeCalls()[1].resolve(home({ tasks: [AL2, task('AL-3', 'Alpha', 'you', 'Third')], questions: [question('prod_round_no_train', ['AL-3'], 'Second?')] }))
    await flush()
    expect(document.activeElement).toBe(search)
  })

  it('a task awaiting two grants shows one grant button', async () => {
    const q = question('grant', ['AL-1'], 'Grant Alpha?', {
      grantTargets: [
        { taskId: 'TASK-AL-1', gate: 'g1', action: 'deploy', pendingReason: null },
        { taskId: 'TASK-AL-1', gate: 'g2', action: 'migrate', pendingReason: null },
      ],
    })
    await open(home({ tasks: [AL1], questions: [q] }))
    expect([...document.querySelectorAll('.home-ask button')].filter((b) => b.textContent === BUTTON.grant)).toHaveLength(1)
  })
})

describe('fix round 1: a result that arrives late', () => {
  it('leaving the home section removes the dialog, and the late answer still shows its toast', async () => {
    await answerYes()
    act(() => { navigateTo('monitor') })
    await flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.body.textContent).not.toContain(DIALOG.title.yes)
    posts()[0].resolve(done('AL-1', 'AL-2'))
    await flush()
    expect(toastText()).toContain(resultText(done('AL-1', 'AL-2') as never, shortOfId).text)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('it does not close a different dialog opened meanwhile', async () => {
    await answerYes()
    act(() => { navigateTo('monitor') })
    await flush()
    act(() => { navigateTo('home') })
    await flush()
    homeCalls()[homeCalls().length - 1].resolve(twoTasks())
    await flush()
    click(exact(BUTTON.notYet))
    expect(dialog()).not.toBeNull()
    posts()[0].resolve(done('AL-1', 'AL-2'))
    await flush()
    expect(dialog()).not.toBeNull()
    expect(dialog()!.textContent).toContain(DIALOG.title.not_yet)
  })

  it('leaving the home section with a dialog open sends nothing', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    act(() => { navigateTo('monitor') })
    await flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(posts()).toEqual([])
  })
})

describe('fix round 1: the review path', () => {
  const summary = {
    taskId: 'TASK-AL-1', title: 'Answer the gate', phase: 'review', verdict: null, inReviewQueue: true, verdictNeedsAttention: false, needsReview: true,
    requiresAction: true, actionKind: null, actionReason: null, recommendedAction: null, decisionPending: false, statusUpdatedAt: null,
    lastReviewedAt: null, confidence: null, issueCounts: { error: 0, warning: 0, suggestion: 0 }, riskLevel: 'none', latestDecision: null, idle: null,
    lastTransition: null, debugRounds: 0, debugEntry: null, waitsOn: [], isReleaseTrain: false,
  }
  const reviewQuestion = (): HomeResponse => home({ tasks: [AL1], questions: [question('review', ['AL-1'], 'Review is ready')] })
  const lastReview = (): Call => callsTo('/api/review')[callsTo('/api/review').length - 1]
  const model = (reviews: unknown[]) => ({ generatedAt: 'x', total: reviews.length, needsReviewCount: 0, actionCount: 0, actionCounts: {}, reviews })

  async function toApply() {
    await open(reviewQuestion())
    click(exact(BUTTON.review))
    await flush()
    lastReview().resolve(model([summary]))
    await flush()
    click(document.querySelector<HTMLButtonElement>('.decision-button[data-action="approve"]')!)
    click([...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').startsWith('Confirm'))!)
    posts().find((c) => c.url === '/api/decisions/TASK-AL-1')!.resolve({}, 201)
    await flush()
    return posts().find((c) => c.url === '/api/home/tasks/TASK-AL-1/apply-decision')!
  }

  it('a failed read says so, a read without the task says that, and no panel opens', async () => {
    await open(reviewQuestion())
    click(exact(BUTTON.review))
    await flush()
    lastReview().reject(new TypeError('down'))
    await flush()
    expect(toastText()).toContain(REVIEW_LOAD_FAILED)
    expect(dialog()).toBeNull()

    click(exact(BUTTON.review))
    await flush()
    lastReview().resolve(model([]))
    await flush()
    expect(toastText()).toContain(REVIEW_MISSING)
    expect(dialog()).toBeNull()
  })

  it.each([
    ['applied', { outcome: 'applied', decision: 'approve', phase: 'done', gates: [], detail: null }],
    ['busy', { outcome: 'busy', decision: 'approve', phase: null, gates: [], detail: null }],
    ['blocked', { outcome: 'blocked', decision: 'approve', phase: null, gates: ['branch:api'], detail: null }],
    ['stale', { outcome: 'stale', decision: 'approve', phase: null, gates: [], detail: 'moved on' }],
    ['failed', { outcome: 'failed', decision: 'approve', phase: null, gates: [], detail: 'lock_held' }],
  ])('applying a recorded decision that comes back %s shows its sentence and reloads', async (_name, response) => {
    const apply = await toApply()
    apply.resolve(response)
    await flush()
    const d = decisionText(response as never, 'AL-1')
    expect(toastText()).toContain(d.raw ? `${d.text} "${d.raw}"` : d.text)
    expect(homeCalls()).toHaveLength(2)
  })

  it('an apply that gets no readable answer says the decision is recorded but not applied, and reloads', async () => {
    const apply = await toApply()
    apply.resolve({ outcome: 'unheard-of' })
    await flush()
    expect(toastText()).toContain(DECISION_NOT_APPLIED)
    expect(homeCalls()).toHaveLength(2)
    expect(toastText()).not.toContain(errorText('network'))
  })

  it('an apply whose request fails says the same', async () => {
    const apply = await toApply()
    apply.reject(new TypeError('down'))
    await flush()
    expect(toastText()).toContain(DECISION_NOT_APPLIED)
    expect(homeCalls()).toHaveLength(2)
  })
})

describe('fix round 2: a change that arrives while a request is pending', () => {
  it('a failed answer after the question gained a task closes the dialog with the error and the change, and reloads', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    const AL3 = task('AL-3', 'Alpha', 'you', 'Third')
    homeCalls()[1].resolve(home({ tasks: [AL1, AL2, AL3], questions: [question('general', ['AL-1', 'AL-2', 'AL-3'], 'Ship Alpha now?')] }))
    await flush()
    expect(dialog()).not.toBeNull()
    posts()[0].reject(new TypeError('down'))
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toBe(`${errorText('network')} ${CHANGED_WHILE_WAITING.answer}`)
    expect(posts()).toHaveLength(1)
    expect(homeCalls()).toHaveLength(3)
  })

  it('the same for a hold dialog, with the task sentence', async () => {
    await open(twoTasks())
    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    type(field('text'), 'wait for Dana')
    click(confirmButton())
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    const held = { ...AL1, group: 'hold' as const, hold: { reason: 'x', by: 'Dana', at: '2026-12-20T00:00:00Z' } }
    homeCalls()[1].resolve(twoTasks({ tasks: [held, AL2], questions: [] }))
    await flush()
    posts()[0].resolve({ error: 'boom' }, 500)
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toBe(`${errorText('server')} ${CHANGED_WHILE_WAITING.task}`)
    expect(homeCalls()).toHaveLength(3)
  })

  it('when nothing changed, a failure still keeps the dialog open with its error', async () => {
    await open(twoTasks())
    click(exact(BUTTON.yes))
    click(confirmButton())
    posts()[0].reject(new TypeError('down'))
    await flush()
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('network'))
    expect(homeCalls()).toHaveLength(1)
    expect(toastText()).toBe('')
  })
})

describe('fix round 2: keeping a due gate hold', () => {
  it('a member that becomes due behind the dialog closes it, since the server would write that task too', async () => {
    const due = { at: '2026-12-20', what: 'look again', due: true }
    const grantQ = () => question('grant', ['AL-1', 'AL-2'], 'Grant Alpha?', {
      grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g', action: 'deploy', pendingReason: null }], due: { at: '2026-12-20', what: 'look again' },
    })
    await open(home({ tasks: [{ ...AL1, checkAfter: due }, AL2], questions: [grantQ()] }))
    click(exact(BUTTON.keepHold))
    expect(dialog()!.textContent).toContain('AL-1')
    type(field('date'), plusDays(3))
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(home({ tasks: [{ ...AL1, checkAfter: due }, { ...AL2, checkAfter: due }], questions: [grantQ()] }))
    await flush()
    expect(dialog()).toBeNull()
    expect(toastText()).toContain(DIALOG_CHANGED)
    expect(posts()).toEqual([])
  })
})

describe('fix round 2: the date field is read when confirm is pressed', () => {
  const stubBad = (input: HTMLInputElement, badInput: boolean) => Object.defineProperty(input, 'validity', { get: () => ({ badInput }), configurable: true })
  const openHold = async () => {
    await open(twoTasks())
    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    type(field('text'), 'wait')
  }

  it('a half-typed date with no event fired is not sent: confirm refuses and shows the date error', async () => {
    await openHold()
    stubBad(field('date'), true)
    expect(confirmButton().disabled).toBe(false)
    click(confirmButton())
    expect(posts()).toEqual([])
    expect(dialog()!.textContent).toContain(errorText('bad_date'))
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(errorText('bad_date'))
  })

  it('clearing the field segment by segment does not leave the error stuck: keyup refreshes it', async () => {
    await openHold()
    const input = field('date')
    stubBad(input, true)
    click(confirmButton())
    expect(dialog()!.textContent).toContain(errorText('bad_date'))
    stubBad(input, false)
    act(() => { input.dispatchEvent(new Event('keyup', { bubbles: true })) })
    expect(dialog()!.textContent).not.toContain(errorText('bad_date'))
    expect(confirmButton().disabled).toBe(false)
    click(confirmButton())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body).toEqual({ reason: 'wait' })
  })

  it('blur refreshes it too', async () => {
    await openHold()
    const input = field('date')
    stubBad(input, true)
    click(confirmButton())
    expect(dialog()!.textContent).toContain(errorText('bad_date'))
    stubBad(input, false)
    act(() => { input.dispatchEvent(new Event('focusout', { bubbles: true })) })
    expect(dialog()!.textContent).not.toContain(errorText('bad_date'))
    expect(confirmButton().disabled).toBe(false)
  })
})

describe('fix round 2: a late grant or review answer', () => {
  const grantHome = () => home({
    tasks: [AL1, AL2],
    questions: [question('grant', ['AL-1'], 'Grant Alpha?', { grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g1', action: 'deploy', pendingReason: null }] })],
  })

  async function submitGrantThenEsc() {
    await open(grantHome())
    click(exact(BUTTON.grant))
    callsTo('/api/authorizations/TASK-AL-1')[0].resolve({
      taskId: 'TASK-AL-1', awaiting: [{ gate: 'g1', action: 'deploy' }], problem: null, grantor: { actor: 'Dana', prefix: 'AL', problem: null },
    })
    await flush()
    type(dialog()!.querySelector<HTMLInputElement>('#grant-scope')!, 'the Alpha release')
    type(dialog()!.querySelector<HTMLInputElement>('#grant-reason')!, 'approved by Dana')
    click(exact('Record grant'))
    key('Escape')
    expect(dialog()).toBeNull()
    return posts().find((c) => c.url === '/api/authorizations/TASK-AL-1/grant')!
  }

  it('does not close the hold dialog opened meanwhile, and keeps what was typed', async () => {
    const grant = await submitGrantThenEsc()
    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    type(field('text'), 'keep this reason')
    grant.resolve({ id: 'G1', action: 'deploy', actor: 'Dana', expiresAt: null }, 201)
    await flush()
    expect(dialog()).not.toBeNull()
    expect(field('text').value).toBe('keep this reason')
    expect(homeCalls()).toHaveLength(2)
  })

  it('does not pull the focus out of a field when nothing is open', async () => {
    const grant = await submitGrantThenEsc()
    const search = document.querySelector<HTMLInputElement>('.frame-search input')!
    search.focus()
    grant.resolve({ id: 'G1', action: 'deploy', actor: 'Dana', expiresAt: null }, 201)
    await flush()
    expect(document.activeElement).toBe(search)
    expect(homeCalls()).toHaveLength(2)
  })

  it('a review decision that finishes after its panel was closed leaves the open dialog alone, and still applies it', async () => {
    const summary = {
      taskId: 'TASK-AL-1', title: 'Answer the gate', phase: 'review', verdict: null, inReviewQueue: true, verdictNeedsAttention: false, needsReview: true,
      requiresAction: true, actionKind: null, actionReason: null, recommendedAction: null, decisionPending: false, statusUpdatedAt: null,
      lastReviewedAt: null, confidence: null, issueCounts: { error: 0, warning: 0, suggestion: 0 }, riskLevel: 'none', latestDecision: null, idle: null,
      lastTransition: null, debugRounds: 0, debugEntry: null, waitsOn: [], isReleaseTrain: false,
    }
    await open(home({ tasks: [AL1, AL2], questions: [question('review', ['AL-1'], 'Review is ready')] }))
    click(exact(BUTTON.review))
    await flush()
    const reviews = callsTo('/api/review')
    reviews[reviews.length - 1].resolve({ generatedAt: 'x', total: 1, needsReviewCount: 1, actionCount: 1, actionCounts: {}, reviews: [summary] })
    await flush()
    click(document.querySelector<HTMLButtonElement>('.decision-button[data-action="approve"]')!)
    click([...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').startsWith('Confirm'))!)
    key('Escape')
    key('Escape')
    expect(dialog()).toBeNull()
    click(rowButtons()[0])
    click(exact(BUTTON.hold))
    type(field('text'), 'keep this reason')
    posts().find((c) => c.url === '/api/decisions/TASK-AL-1')!.resolve({}, 201)
    await flush()
    expect(dialog()).not.toBeNull()
    expect(field('text').value).toBe('keep this reason')
    const apply = posts().find((c) => c.url === '/api/home/tasks/TASK-AL-1/apply-decision')!
    expect(apply).toBeDefined()
    apply.resolve({ outcome: 'applied', decision: 'approve', phase: 'done', gates: [], detail: null })
    await flush()
    expect(homeCalls()).toHaveLength(2)
    expect(dialog()).not.toBeNull()
  })
})

describe('fix round 2: focus after cancelling a dialog whose button is now disabled', () => {
  it('an answer dialog sends focus to the question heading', async () => {
    await open(twoTasks())
    const yes = exact(BUTTON.yes)
    yes.focus()
    click(yes)
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(twoTasks({ tasks: [AL1, { ...AL2, busy: true }] }))
    await flush()
    expect(yes.disabled).toBe(true)
    click(exact(BUTTON.cancel))
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.closest('.home-ask')).not.toBeNull()
  })

  it('a hold dialog sends focus to the task detail heading', async () => {
    await open(twoTasks())
    click(rowButtons()[0])
    const hold = exact(BUTTON.hold)
    hold.focus()
    click(hold)
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(twoTasks({ tasks: [{ ...AL1, busy: true }, AL2] }))
    await flush()
    expect(hold.disabled).toBe(true)
    click(exact(BUTTON.cancel))
    expect(document.activeElement?.tagName).toBe('H3')
    expect(document.activeElement?.closest('.home-detail')).not.toBeNull()
  })
})

describe('fix round 3: focus when the task itself leaves the page behind a hold dialog', () => {
  const AL3 = task('AL-3', 'Alpha', 'you', 'Third')
  const withQuestion = (): HomeResponse => home({ tasks: [AL1, AL2, AL3], questions: [question('general', ['AL-2'], 'Still here?')] })
  const without = (extra: Partial<HomeResponse> = {}): HomeResponse =>
    home({ tasks: [AL2, AL3], questions: [question('general', ['AL-2'], 'Still here?')], ...extra })

  async function openHoldOnFirst() {
    await open(withQuestion())
    click(rowButtons().find((r) => (r.textContent ?? '').includes('Answer the gate'))!)
    const hold = exact(BUTTON.hold)
    hold.focus()
    click(hold)
  }

  it('the dialog closes and focus goes to the question heading, not to body', async () => {
    await openHoldOnFirst()
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(without())
    await flush()
    expect(dialog()).toBeNull()
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.closest('.home-ask')).not.toBeNull()
  })

  it('a request that fails after the task was gone ends on the question heading too', async () => {
    await openHoldOnFirst()
    type(field('text'), 'wait for Dana')
    click(confirmButton())
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(without())
    await flush()
    posts()[0].reject(new TypeError('down'))
    await flush()
    expect(dialog()).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.tagName).toBe('H2')
  })

  it('with no question on the page either, focus goes to the task list heading', async () => {
    await openHoldOnFirst()
    act(() => { window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT)) })
    await flush()
    homeCalls()[1].resolve(without({ questions: [] }))
    await flush()
    expect(dialog()).toBeNull()
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.closest('.home-tasks')).not.toBeNull()
  })
})
