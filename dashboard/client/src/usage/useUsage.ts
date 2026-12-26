import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageDaysResponse, UsageSummaryResponse } from '../../../shared/usage';
import { apiFetch } from '../api';

export type UsageStatus = 'loading' | 'ready' | 'hidden' | 'failed';
export interface UsageState<T> { status: UsageStatus; data: T | null }
/** What the hooks return: `reload` asks again now. */
export type UsageLoad<T> = UsageState<T> & { reload: () => void };

const SUMMARY_REFRESH_MS = 60_000;
/** While the server is reading: its answer describes the moment before that read has ended. */
const READING_REFRESH_MS = 5_000;
const HIDDEN: UsageState<never> = { status: 'hidden', data: null };
const LOADING: UsageState<never> = { status: 'loading', data: null };

/** Fetches JSON and throws an error carrying the HTTP `status` when the answer is not ok. */
export async function fetchUsage<T>(path: string): Promise<T> {
  const res = await apiFetch(path);
  if (!res.ok) throw Object.assign(new Error(`HTTP error! status: ${res.status}`), { status: res.status });
  return res.json() as Promise<T>;
}

/**
 * Asks for usage and publishes each answer. 403 and 404 mean the feature is not for this
 * office or this machine (hidden, no data); another failure keeps the last data; an older
 * request that ends after a newer one is dropped.
 */
export function usageLoader<T>(request: () => Promise<T>, publish: (state: UsageState<T>) => void) {
  let data: T | null = null;
  let sent = 0;
  let answered = 0;
  let stopped = false;
  const answer = (id: number, status: UsageStatus) => {
    answered = id;
    publish({ status, data });
  };
  return {
    load() {
      const id = ++sent;
      const current = () => !stopped && id > answered;
      request().then(
        (value) => { if (current()) { data = value; answer(id, 'ready'); } },
        (error: unknown) => {
          if (!current()) return;
          const status = (error as { status?: unknown } | null)?.status;
          if (status === 403 || status === 404) { data = null; answer(id, 'hidden'); } else answer(id, 'failed');
        },
      );
    },
    stop() { stopped = true; },
  };
}

/**
 * Loads once when enabled (the menu needs that answer whatever section is open). While `active`, a
 * section that shows usage is open, it asks again on becoming active, every 60 seconds (5 while the
 * last answer says reading) as long as the tab is visible, and when the tab becomes visible again.
 * A hidden answer ends the polling: it does not change until the page is loaded again. Makes no
 * request when not enabled, and starts again from loading when it is enabled later.
 */
export function useUsageSummary(enabled: boolean, active: boolean): UsageLoad<UsageSummaryResponse> {
  const [state, setState] = useState<UsageState<UsageSummaryResponse>>(LOADING);
  const loaderRef = useRef<ReturnType<typeof usageLoader> | null>(null);
  useEffect(() => {
    if (!enabled) {
      setState(LOADING);
      return undefined;
    }
    const loader = usageLoader(() => fetchUsage<UsageSummaryResponse>('/api/usage/summary'), setState);
    loaderRef.current = loader;
    loader.load();
    return () => loader.stop();
  }, [enabled]);

  const polling = enabled && active && state.status !== 'hidden';
  const every = state.status === 'ready' && state.data?.scan.state === 'reading' ? READING_REFRESH_MS : SUMMARY_REFRESH_MS;
  useEffect(() => {
    if (!polling) return undefined;
    const ask = () => { if (document.visibilityState === 'visible') loaderRef.current?.load(); };
    const timer = setInterval(ask, every);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [polling, every]);

  const wasActive = useRef(active);
  useEffect(() => {
    if (polling && !wasActive.current) loaderRef.current?.load();
    wasActive.current = active;
  }, [active]);
  const reload = useCallback(() => loaderRef.current?.load(), []);
  return { ...(enabled ? state : HIDDEN), reload };
}

/** Loads when `days` changes; the previous data stays until the new answer arrives. Makes no request when not enabled. */
export function useUsageDays(days: 7 | 30 | 90, enabled: boolean): UsageLoad<UsageDaysResponse> {
  const [state, setState] = useState<UsageState<UsageDaysResponse>>(LOADING);
  const loaderRef = useRef<ReturnType<typeof usageLoader> | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    setState((previous) => (previous.status === 'loading' ? previous : { status: 'loading', data: previous.data }));
    const loader = usageLoader(() => fetchUsage<UsageDaysResponse>(`/api/usage?days=${days}`), setState);
    loaderRef.current = loader;
    loader.load();
    return () => loader.stop();
  }, [days, enabled]);
  const reload = useCallback(() => loaderRef.current?.load(), []);
  return { ...(enabled ? state : HIDDEN), reload };
}
