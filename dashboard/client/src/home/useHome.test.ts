import { describe, expect, it } from 'vitest'
import type { HomeResponse } from '../../../shared/home'
import { homeLoader, nextLoad, type HomeLoad } from './useHome'

const home = (openTotal: number): HomeResponse => ({
  generatedAt: '2026-12-26T10:00:00Z', timezone: 'Asia/Bangkok', openTotal,
  counts: {
    you: { tasks: 0, oldestDays: null }, work: { tasks: 0, oldestDays: null }, other: { tasks: 0, oldestDays: null },
    close: { tasks: 0, oldestDays: null }, hold: { tasks: 0, oldestDays: null }, quiet: { tasks: 0, oldestDays: null },
  },
  tasks: [], questions: [], projects: [], days: [], agents: [], coverage: { tasksWithOperator: 0, tasksTotal: 0 },
  attentionElsewhere: 0, closedIds: [], reachProblem: null,
})

const ok = (h: HomeResponse) => ({ type: 'ok' as const, home: h })
const bad = (message: string) => ({ type: 'error' as const, message })

describe('home load state', () => {
  it('a failed reload after a good one keeps the data and marks it stale', () => {
    const ready = nextLoad({ status: 'loading' }, ok(home(1)))
    expect(ready).toEqual({ status: 'ready', home: home(1), stale: false, error: null })
    expect(nextLoad(ready, bad('down'))).toEqual({ status: 'ready', home: home(1), stale: true, error: 'down' })
    expect(nextLoad(nextLoad(ready, bad('down')), ok(home(2)))).toEqual({ status: 'ready', home: home(2), stale: false, error: null })
  })

  it('a failed first load is failed', () => {
    expect(nextLoad({ status: 'loading' }, bad('down'))).toEqual({ status: 'failed', error: 'down' })
    const failed: HomeLoad = { status: 'failed', error: 'down' }
    expect(nextLoad(failed, bad('again'))).toEqual({ status: 'failed', error: 'again' })
    expect(nextLoad(failed, ok(home(3))).status).toBe('ready')
  })
})

function setup() {
  const requests: { resolve(h: HomeResponse): void; reject(e: Error): void }[] = []
  const published: HomeLoad[] = []
  const loader = homeLoader(
    () => new Promise((resolve, reject) => { requests.push({ resolve, reject }) }),
    (load) => { published.push(load) },
  )
  return { loader, requests, published }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('home loader', () => {
  it('an answer that arrives after a newer answer is dropped', async () => {
    const { loader, requests, published } = setup()
    loader.load()
    loader.load()
    requests[1].resolve(home(2))
    await settle()
    requests[0].resolve(home(1))
    await settle()
    expect(published).toEqual([{ status: 'ready', home: home(2), stale: false, error: null }])
  })

  it('a failure that arrives after a newer success is dropped', async () => {
    const { loader, requests, published } = setup()
    loader.load()
    loader.load()
    requests[1].resolve(home(2))
    await settle()
    requests[0].reject(new Error('timed out'))
    await settle()
    expect(published).toEqual([{ status: 'ready', home: home(2), stale: false, error: null }])
  })

  it('a failed reload is published as stale data', async () => {
    const { loader, requests, published } = setup()
    loader.load()
    requests[0].resolve(home(1))
    await settle()
    loader.load()
    requests[1].reject(new Error('down'))
    await settle()
    expect(published.at(-1)).toEqual({ status: 'ready', home: home(1), stale: true, error: 'down' })
  })

  it('nothing is published after stop', async () => {
    const { loader, requests, published } = setup()
    loader.load()
    loader.stop()
    requests[0].resolve(home(1))
    await settle()
    expect(published).toEqual([])
  })
})
