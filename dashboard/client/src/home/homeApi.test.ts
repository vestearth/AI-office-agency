// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchReview, isActionResponse, isApplyResponse, postAnswer, postApplyDecision, postHold, postRelease, readWrite } from './homeApi'

describe('readWrite', () => {
  it('a 200 with a body is ok', () => {
    expect(readWrite(200, { results: [] })).toEqual({ ok: true, body: { results: [] } })
  })

  it('a refused body keeps its code and the server message', () => {
    expect(readWrite(409, { code: 'gone', error: 'This question is no longer open' })).toEqual({ ok: false, code: 'gone', message: 'This question is no longer open' })
    expect(readWrite(400, { code: 'bad_date', error: 'until is before today' })).toMatchObject({ ok: false, code: 'bad_date' })
    expect(readWrite(400, { code: 'bad_reason', error: 'r' })).toMatchObject({ code: 'bad_reason' })
    expect(readWrite(400, { code: 'not_allowed', error: 'n' })).toMatchObject({ code: 'not_allowed' })
  })

  it('a 2xx without a readable body is a network failure, not a server failure', () => {
    expect(readWrite(200, undefined)).toMatchObject({ ok: false, code: 'network' })
    expect(readWrite(200, 'text')).toMatchObject({ ok: false, code: 'network' })
  })

  it('bad_request, an unknown code, an unknown status and a refusal body that is not JSON are all a server failure', () => {
    expect(readWrite(400, { code: 'bad_request', error: 'x' })).toEqual({ ok: false, code: 'server', message: 'x' })
    expect(readWrite(500, { error: 'boom' })).toEqual({ ok: false, code: 'server', message: 'boom' })
    expect(readWrite(500, undefined)).toMatchObject({ ok: false, code: 'server' })
    expect(readWrite(404, { code: 'mystery', error: 'm' })).toMatchObject({ code: 'server' })
  })
})

describe('the post helpers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a request that never reaches the server is a network failure', async () => {
    localStorage.setItem('dashboard_token', '')
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
    expect(await postAnswer({ questionId: 'q', answer: 'yes', taskIds: ['TASK-AL-1'], text: null })).toEqual({ ok: false, code: 'network', message: 'Failed to fetch' })
    expect(await postHold('TASK-AL-1', { reason: 'r' })).toMatchObject({ ok: false, code: 'network' })
    expect(await postRelease('TASK-AL-1')).toMatchObject({ ok: false, code: 'network' })
    expect(await postApplyDecision('TASK-AL-1')).toMatchObject({ ok: false, code: 'network' })
  })

  it('each helper posts JSON to its own route', async () => {
    localStorage.setItem('dashboard_token', '')
    const seen: { url: string; method?: string; body?: unknown }[] = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      seen.push({ url, method: init.method, body: init.body })
      return Promise.resolve(new Response(JSON.stringify({ results: [] }), { status: 200 }))
    })
    await postAnswer({ questionId: 'TASK-AL-1', answer: 'yes', taskIds: ['TASK-AL-1'], text: null })
    await postHold('TASK-AL-1', { reason: 'r', until: '2027-01-15' })
    await postRelease('TASK-AL-1')
    await postApplyDecision('TASK-AL-1')
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'POST /api/home/answer', 'POST /api/home/tasks/TASK-AL-1/hold', 'POST /api/home/tasks/TASK-AL-1/release', 'POST /api/home/tasks/TASK-AL-1/apply-decision',
    ])
    expect(JSON.parse(String(seen[0].body))).toEqual({ questionId: 'TASK-AL-1', answer: 'yes', taskIds: ['TASK-AL-1'], text: null })
    expect(JSON.parse(String(seen[1].body))).toEqual({ reason: 'r', until: '2027-01-15' })
  })
})

describe('a 2xx that is not the route\'s shape is not a readable answer', () => {
  it('shapes are checked per route', () => {
    expect(isActionResponse({ results: [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }] })).toBe(true)
    expect(isActionResponse({ results: [] })).toBe(true)
    for (const bad of [{}, [], null, 'x', { results: 'x' }, { results: [{ taskId: 'TASK-AL-1', outcome: 'maybe' }] }, { results: [null] }]) {
      expect(isActionResponse(bad), JSON.stringify(bad)).toBe(false)
    }
    expect(isApplyResponse({ outcome: 'applied', decision: null, phase: null, gates: [], detail: null })).toBe(true)
    for (const bad of [{}, [], { outcome: 'applied' }, { outcome: 'weird', gates: [] }]) expect(isApplyResponse(bad), JSON.stringify(bad)).toBe(false)
  })

  it('a 200 with the wrong shape is a network failure for each helper', async () => {
    localStorage.setItem('dashboard_token', '')
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({}), { status: 200 })))
    expect(await postAnswer({ questionId: 'q', answer: 'yes', taskIds: ['TASK-AL-1'], text: null })).toMatchObject({ ok: false, code: 'network' })
    expect(await postHold('TASK-AL-1', { reason: 'r' })).toMatchObject({ ok: false, code: 'network' })
    expect(await postRelease('TASK-AL-1')).toMatchObject({ ok: false, code: 'network' })
    expect(await postApplyDecision('TASK-AL-1')).toMatchObject({ ok: false, code: 'network' })
  })
})

describe('fetchReview', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('tells a failed read from a read that has no summary for the task', async () => {
    localStorage.setItem('dashboard_token', '')
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({ reviews: [{ taskId: 'TASK-AL-2' }] }), { status: 200 })))
    expect(await fetchReview('TASK-AL-1')).toEqual({ status: 'missing' })
    expect(await fetchReview('TASK-AL-2')).toMatchObject({ status: 'found' })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}', { status: 500 })))
    expect(await fetchReview('TASK-AL-1')).toEqual({ status: 'failed' })
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('x')))
    expect(await fetchReview('TASK-AL-1')).toEqual({ status: 'failed' })
  })
})
