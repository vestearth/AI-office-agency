import { useCallback, useEffect, useRef, useState } from 'react'
import type { HomeResponse } from '../../../shared/home'
import { apiFetchJson } from '../api'
import { useDashboardRefresh } from '../hooks/useDashboardRefresh'

export type HomeLoad =
  | { status: 'loading' }
  | { status: 'ready'; home: HomeResponse; stale: boolean; error: string | null }
  | { status: 'failed'; error: string }

/** One answer applied to the load state: a failed reload keeps the data it had and says it is stale. */
export function nextLoad(prev: HomeLoad, event: { type: 'ok'; home: HomeResponse } | { type: 'error'; message: string }): HomeLoad {
  if (event.type === 'ok') return { status: 'ready', home: event.home, stale: false, error: null }
  if (prev.status === 'ready') return { status: 'ready', home: prev.home, stale: true, error: event.message }
  return { status: 'failed', error: event.message }
}

/**
 * Asks for /api/home and publishes each answer. An answer that ends after a newer request has
 * already answered is dropped; nothing is published after stop.
 */
export function homeLoader(request: () => Promise<HomeResponse>, publish: (load: HomeLoad) => void) {
  let load: HomeLoad = { status: 'loading' }
  let sent = 0
  let answered = 0
  let stopped = false
  const settle = (id: number, event: Parameters<typeof nextLoad>[1]) => {
    if (stopped || id <= answered) return
    answered = id
    load = nextLoad(load, event)
    publish(load)
  }
  return {
    load() {
      const id = ++sent
      request().then(
        (home) => settle(id, { type: 'ok', home }),
        (error: unknown) => settle(id, { type: 'error', message: error instanceof Error ? error.message : String(error) }),
      )
    },
    stop() { stopped = true },
  }
}

/** While `active`, loads the home page when it opens and again on every dashboard refresh; the page calls the reducer's sync when a new home arrives. */
export function useHome(active: boolean): { load: HomeLoad; reload: () => void } {
  const [load, setLoad] = useState<HomeLoad>({ status: 'loading' })
  const loader = useRef<ReturnType<typeof homeLoader> | null>(null)
  // Declared before useDashboardRefresh so the loader exists when its first refresh runs.
  useEffect(() => {
    const current = homeLoader(() => apiFetchJson<HomeResponse>('/api/home'), setLoad)
    loader.current = current
    return () => current.stop()
  }, [])
  // Inactive: nothing is sent and the last state stays. A change of `active` re-runs the refresh effect, so opening the page loads once.
  const reload = useCallback(() => { if (active) loader.current?.load() }, [active])
  useDashboardRefresh(reload)
  return { load, reload }
}
