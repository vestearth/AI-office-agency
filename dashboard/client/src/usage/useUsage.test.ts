// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usageLoader, useUsageDays, useUsageSummary, type UsageState } from './useUsage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Req = { resolve(v: string): void; reject(e: Error): void };
function setup() {
  const requests: Req[] = [];
  const published: UsageState<string>[] = [];
  const loader = usageLoader<string>(
    () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
    (s) => { published.push(s); },
  );
  return { loader, requests, published };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const failure = (status?: number) => Object.assign(new Error('failed'), status === undefined ? {} : { status });

describe('usage loader', () => {
  it('403 and 404 hide the feature', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].resolve('first');
    await settle();
    loader.load();
    requests[1].reject(failure(403));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'hidden', data: null });
    loader.load();
    requests[2].reject(failure(404));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'hidden', data: null });
    loader.load();
    requests[3].resolve('back');
    await settle();
    expect(published.at(-1)).toEqual({ status: 'ready', data: 'back' });
  });

  it('another failure keeps the last data', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].reject(failure(500));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'failed', data: null });
    loader.load();
    requests[1].resolve('first');
    await settle();
    loader.load();
    requests[2].reject(failure());
    await settle();
    expect(published.at(-1)).toEqual({ status: 'failed', data: 'first' });
    loader.load();
    requests[3].resolve('second');
    await settle();
    expect(published.at(-1)).toEqual({ status: 'ready', data: 'second' });
  });

  it('a late older answer is dropped', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    loader.load();
    requests[1].resolve('newer');
    await settle();
    requests[0].resolve('older');
    await settle();
    expect(published).toEqual([{ status: 'ready', data: 'newer' }]);
    loader.load();
    loader.stop();
    requests[2].resolve('after stop');
    await settle();
    expect(published).toHaveLength(1);
  });
});

describe('usage hooks', () => {
  let root: Root;
  let urls: string[];
  let status: number;
  let scan: { state: 'idle' | 'reading' };
  let seen: (UsageState<unknown> & { reload: () => void })[];

  beforeEach(() => {
    vi.useFakeTimers();
    urls = [];
    status = 200;
    scan = { state: 'idle' };
    seen = [];
    localStorage.setItem('dashboard_token', '');
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      urls.push(String(input));
      return Promise.resolve(new Response(JSON.stringify({ n: urls.length, scan }), { status }));
    });
    root = createRoot(document.createElement('div'));
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const Summary = ({ enabled, active = true }: { enabled: boolean; active?: boolean }) => { seen.push(useUsageSummary(enabled, active)); return null; };
  const Days = ({ days }: { days: 7 | 30 | 90 }) => { seen.push(useUsageDays(days, true)); return null; };
  const show = (enabled: boolean, active = true) => act(async () => { root.render(createElement(Summary, { enabled, active })); });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const last = () => seen[seen.length - 1];

  it('the summary is asked for again every minute, until the answer is hidden', async () => {
    await show(true);
    expect(last()).toMatchObject({ status: 'ready', data: { n: 1 } });
    status = 403;
    await pass(60_000);
    expect(urls).toHaveLength(2);
    expect(last()).toMatchObject({ status: 'hidden', data: null });
    await pass(600_000);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(urls).toHaveLength(2);
  });

  it('while the last answer says reading the summary is asked again after five seconds, and only while the tab is visible', async () => {
    scan = { state: 'reading' };
    await show(true);
    await pass(5_000);
    expect(urls).toHaveLength(2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await pass(60_000);
    expect(urls).toHaveLength(2);
    delete (document as { visibilityState?: string }).visibilityState;
    scan = { state: 'idle' };
    await pass(5_000);
    expect(urls).toHaveLength(3);
    await pass(59_000);
    expect(urls).toHaveLength(3);
    await pass(1_000);
    expect(urls).toHaveLength(4);
  });

  it('a failure while reading goes back to asking every minute', async () => {
    scan = { state: 'reading' };
    await show(true);
    status = 500;
    await pass(5_000);
    expect(urls).toHaveLength(2);
    await pass(59_000);
    expect(urls).toHaveLength(2);
    await pass(1_000);
    expect(urls).toHaveLength(3);
  });

  it('while another section is open only the first answer is asked for; opening one that shows usage asks at once', async () => {
    await show(true, false);
    expect(urls).toHaveLength(1);
    expect(last().status).toBe('ready');
    await pass(600_000);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(urls).toHaveLength(1);
    await show(true, true);
    expect(urls).toHaveLength(2);
    await pass(60_000);
    expect(urls).toHaveLength(3);
    await show(true, false);
    await pass(600_000);
    expect(urls).toHaveLength(3);
  });

  it('a hidden answer is not asked again when a section that shows usage is opened', async () => {
    status = 404;
    await show(true, false);
    await show(true, true);
    expect(urls).toHaveLength(1);
  });

  it('turning the summary on again starts from loading, not from the old state', async () => {
    status = 403;
    await show(true);
    expect(last().status).toBe('hidden');
    await show(false);
    status = 200;
    seen = [];
    await show(true);
    expect(seen[0]).toMatchObject({ status: 'loading', data: null });
    expect(last().status).toBe('ready');
  });

  it('reload asks again after a failure', async () => {
    status = 500;
    await show(true);
    expect(last().status).toBe('failed');
    status = 200;
    await act(async () => { last().reload(); });
    expect(last()).toMatchObject({ status: 'ready', data: { n: 2 } });
  });

  it('reload of the days asks for the range on screen', async () => {
    status = 500;
    await act(async () => { root.render(createElement(Days, { days: 7 })); });
    expect(last().status).toBe('failed');
    status = 200;
    await act(async () => { last().reload(); });
    expect(last().status).toBe('ready');
    expect(urls.every((u) => u.endsWith('/api/usage?days=7'))).toBe(true);
    expect(urls).toHaveLength(2);
  });
});
