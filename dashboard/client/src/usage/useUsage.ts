import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageDaysResponse, UsageSummaryResponse } from '../../../shared/usage';
import { apiFetch } from '../api';

export type UsageStatus = 'loading' | 'ready' | 'hidden' | 'failed';
export interface UsageState<T> { status: UsageStatus; data: T | null }
/** What the hooks return: `reload` asks again now. */
export type UsageLoad<T> = UsageState<T> & { reload: () => void };

const SUMMARY_REFRESH_MS = 60_000;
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
 * Loads on mount, every 60 seconds while the tab is visible, and once when it becomes visible again.
 * A hidden answer ends the polling: it does not change until the page is loaded again. Makes no
 * request when not enabled, and starts again from loading when it is enabled later.
 */
export function useUsageSummary(enabled: boolean): UsageLoad<UsageSummaryResponse> {
  const [state, setState] = useState<UsageState<UsageSummaryResponse>>(LOADING);
  const loaderRef = useRef<ReturnType<typeof usageLoader> | null>(null);
  useEffect(() => {
    if (!enabled) {
      setState(LOADING);
      return undefined;
    }
    const visible = () => document.visibilityState === 'visible';
    const onVisibility = () => { if (visible()) loader.load(); };
    const timer = setInterval(() => { if (visible()) loader.load(); }, SUMMARY_REFRESH_MS);
    const stopPolling = () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    const loader = usageLoader(() => fetchUsage<UsageSummaryResponse>('/api/usage/summary'), (next) => {
      setState(next);
      if (next.status === 'hidden') stopPolling();
    });
    loaderRef.current = loader;
    document.addEventListener('visibilitychange', onVisibility);
    loader.load();
    return () => {
      loader.stop();
      stopPolling();
    };
  }, [enabled]);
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
