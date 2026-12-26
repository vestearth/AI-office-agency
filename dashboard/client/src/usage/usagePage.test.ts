// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZERO_TOKENS, type ToolSummary, type UsageDayRow, type UsageDaysResponse, type UsageSummaryResponse } from '../../../shared/usage';
import App from '../App';
import { MENU_LABEL } from '../home/homeText';
import { NO_OFFICE } from '../officeMenu';
import { CACHE_TOGGLE, COST_NOTE, EMPTY_RANGE, LOAD_FAILED, NO_PRICE, PAGE_TITLE, RANGE_LABEL, RETRY, SCAN } from './usageText';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { status: number; body: unknown };
const NEVER = new Promise<Response>(() => {});
let root: Root;
let el: HTMLDivElement;
let urls: string[];
/** Answers by path and query; a path that is not here never answers. */
let answers: Record<string, Answer>;

const tool = (name: ToolSummary['tool']): ToolSummary => ({ tool: name, quota: { state: 'ok', plan: null, readAt: null, windows: [], detail: null }, today: ZERO_TOKENS });
const summary = (over: Partial<UsageSummaryResponse> = {}): UsageSummaryResponse => ({
  generatedAt: '2026-12-26T10:00:00Z', timezone: 'Asia/Bangkok', today: '2026-12-26', tools: [tool('claude'), tool('codex')],
  scan: { state: 'idle', filesLeft: 0, finishedAt: null }, ...over,
});
const row = (day: string, model: string, main: number, costUsd: number | null): UsageDayRow =>
  ({ day, tool: 'claude', model, tokens: { ...ZERO_TOKENS, input: main, cacheRead: main * 3, cacheWrite: 1000, cacheWrite1h: 500 }, costUsd });
const range = (days: 7 | 30 | 90, from: string, rows: UsageDayRow[], over: Partial<UsageSummaryResponse> = {}): UsageDaysResponse =>
  ({ ...summary(over), days, from, rows, unpricedModels: [] });
const ok = (body: unknown): Answer => ({ status: 200, body });
const ROWS = [row('2026-12-25', 'model-a', 8500, 1.5), row('2026-12-26', 'model-b', 500, null)];

beforeEach(() => {
  urls = [];
  answers = {
    '/api/office': ok({ ...NO_OFFICE, menu: { ...NO_OFFICE.menu, usage: true } }),
    '/api/usage/summary': ok(summary()),
    '/api/usage?days=30': ok(range(30, '2026-11-27', ROWS)),
    '/api/home': ok({
      generatedAt: '2026-12-26T10:00:00Z', timezone: 'Asia/Bangkok', openTotal: 0,
      counts: Object.fromEntries(['you', 'work', 'other', 'hold', 'quiet', 'close'].map((g) => [g, { tasks: 0, oldestDays: null }])),
      tasks: [], questions: [], projects: [], days: [], agents: [], coverage: { tasksWithOperator: 0, tasksTotal: 0 },
      attentionElsewhere: 0, closedIds: [], reachProblem: null,
    }),
  };
  localStorage.setItem('dashboard_token', '');
  vi.stubGlobal('EventSource', function () { return Object.assign(new EventTarget(), { close: vi.fn() }); });
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const url = String(input).replace(/^https?:\/\/[^/]+/, '');
    urls.push(url);
    const answer = answers[url];
    return answer ? Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } })) : NEVER;
  });
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => { root.unmount(); });
  el.remove();
  window.history.replaceState(null, '', window.location.pathname);
  vi.unstubAllGlobals();
});

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
async function open(search: string) {
  window.history.replaceState(null, '', `${window.location.pathname}${search}`);
  act(() => { root.render(createElement(App)); });
  await flush();
}
const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label);
const click = async (target: HTMLElement) => { act(() => { target.click(); }); await flush(); };
const page = () => el.querySelector('.usage-page');
const tools = () => [...el.querySelectorAll<HTMLElement>('.usage-tool')];

describe('usage in the app', () => {
  it('a machine that is refused sees no card and no menu entry, and the usage address opens the home page', async () => {
    answers['/api/usage/summary'] = { status: 403, body: { error: 'local_only' } };
    await open('?tab=usage');
    expect(page()).toBeNull();
    expect(el.querySelector('.frame-home')).not.toBeNull();
    expect(el.querySelector('.home-empty')).not.toBeNull();
    expect(el.querySelector('.usage-card')).toBeNull();
    expect(window.location.search).toBe('');
    await click(button(MENU_LABEL.more)!);
    expect(button(MENU_LABEL.operations)).toBeDefined();
    expect(button(MENU_LABEL.usage)).toBeUndefined();
  });

  it('an office that has it off is asked nothing about usage', async () => {
    answers['/api/office'] = ok(NO_OFFICE);
    await open('?tab=usage');
    expect(el.querySelector('.frame-home')).not.toBeNull();
    expect(urls.filter((u) => u.startsWith('/api/usage'))).toEqual([]);
  });

  it('the home strip shows a card per tool, which opens the usage page; the menu opens it too', async () => {
    await open('');
    const cards = el.querySelectorAll<HTMLAnchorElement>('.frame-agents a.usage-card');
    expect(cards).toHaveLength(2);
    await click(cards[0]);
    expect(page()!.querySelector('h1')!.textContent).toBe(PAGE_TITLE);
    expect(window.location.search).toBe('?tab=usage');
    await click(button(MENU_LABEL.home)!);
    expect(page()).toBeNull();
    await click(button(MENU_LABEL.more)!);
    await click(button(MENU_LABEL.usage)!);
    expect(page()).not.toBeNull();
    expect(urls.filter((u) => u === '/api/usage/summary')).toHaveLength(1);
  });

  it('while the summary is loading the page stays and shows only its title', async () => {
    delete answers['/api/usage/summary'];
    await open('?tab=usage');
    expect(page()!.textContent).toBe(PAGE_TITLE);
    expect(window.location.search).toBe('?tab=usage');
  });
});

describe('usage page', () => {
  it('draws one bar per day on a shared axis, and a table by model', async () => {
    await open('?tab=usage');
    const [claude, codex] = tools();
    expect(claude.querySelectorAll('svg rect')).toHaveLength(30);
    expect(claude.querySelector('svg')!.getAttribute('aria-label')).toContain('Claude Code');
    expect(claude.querySelector('.usage-axis')!.textContent).toBe('10k');
    expect([...claude.querySelectorAll('svg title')].at(-2)!.textContent).toBe('25 ธ.ค. 10k');
    expect(claude.querySelector('.usage-dates')!.textContent).toBe('27 พ.ย.26 ธ.ค.');
    const cells = [...claude.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(cells).toEqual([
      ['model-a', '8.5k', '25.5k', '1.5k', '0', '$1.50'],
      ['model-b', '500', '1.5k', '1.5k', '0', NO_PRICE],
    ]);
    expect(claude.textContent).toContain(COST_NOTE);
    expect(codex.textContent).toContain(EMPTY_RANGE);
    expect(codex.querySelector('svg, table')).toBeNull();
    expect(page()!.querySelector('a')).toBeNull();
  });

  it('the cache toggle adds the cache bars and rescales the axis', async () => {
    await open('?tab=usage');
    const box = el.querySelector<HTMLInputElement>('.usage-page input[type="checkbox"]')!;
    expect(box.checked).toBe(false);
    expect(box.closest('label')!.textContent).toContain(CACHE_TOGGLE);
    await click(box);
    expect(tools()[0].querySelectorAll('svg rect')).toHaveLength(60);
    expect(tools()[0].querySelector('.usage-axis')!.textContent).toBe('35.5k');
  });

  it('keeps the old range on screen, under its own dates, until the new one arrives', async () => {
    await open('?tab=usage');
    expect(button(RANGE_LABEL[30])!.getAttribute('aria-pressed')).toBe('true');
    await click(button(RANGE_LABEL[7])!);
    expect(button(RANGE_LABEL[7])!.getAttribute('aria-pressed')).toBe('true');
    expect(button(RANGE_LABEL[30])!.getAttribute('aria-pressed')).toBe('false');
    expect(urls).toContain('/api/usage?days=7');
    expect(tools()[0].querySelectorAll('svg rect')).toHaveLength(30);
    expect(tools()[0].querySelector('.usage-dates')!.textContent).toContain('27 พ.ย.');
  });

  it('a failure says so, and retry asks for both answers again', async () => {
    answers['/api/usage/summary'] = { status: 500, body: {} };
    answers['/api/usage?days=30'] = { status: 500, body: {} };
    await open('?tab=usage');
    expect(page()!.textContent).toContain(LOAD_FAILED);
    answers['/api/usage/summary'] = ok(summary());
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', ROWS));
    await click(button(RETRY)!);
    expect(page()!.textContent).not.toContain(LOAD_FAILED);
    expect(tools()).toHaveLength(2);
    expect(tools()[0].querySelector('svg')).not.toBeNull();
  });

  it('says that old records are still being read, and asks for the days again once they are done', async () => {
    const reading = { scan: { state: 'reading' as const, filesLeft: 12, finishedAt: null } };
    answers['/api/usage/summary'] = ok(summary(reading));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', [], reading));
    await open('?tab=usage');
    expect(page()!.textContent).toContain(SCAN(12));
    answers['/api/usage/summary'] = ok(summary());
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', ROWS));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(page()!.textContent).not.toContain(SCAN(12));
    expect(tools()[0].querySelector('table')).not.toBeNull();
  });

  const visible = async () => { act(() => { document.dispatchEvent(new Event('visibilitychange')); }); await flush(); };
  const daysAsked = () => urls.filter((u) => u === '/api/usage?days=30').length;
  const T1 = '2026-12-26T10:00:00Z';
  const T2 = '2026-12-26T10:01:05Z';

  it('a routine check with nothing left to read shows no reading line and keeps the empty text', async () => {
    const checking = { scan: { state: 'reading' as const, filesLeft: 0, finishedAt: T1 } };
    answers['/api/usage/summary'] = ok(summary(checking));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', ROWS, checking));
    await open('?tab=usage');
    expect(el.querySelector('.usage-scan')).toBeNull();
    expect(tools()[1].textContent).toContain(EMPTY_RANGE);
    expect(daysAsked()).toBe(1);
  });

  it('during the first read the page says no range is empty, and each summary brings the days read so far', async () => {
    const reading = (filesLeft: number) => ({ scan: { state: 'reading' as const, filesLeft, finishedAt: null } });
    answers['/api/usage/summary'] = ok(summary(reading(12)));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', [], reading(12)));
    await open('?tab=usage');
    expect(page()!.textContent).toContain(SCAN(12));
    expect(page()!.textContent).not.toContain(EMPTY_RANGE);
    answers['/api/usage/summary'] = ok(summary(reading(5)));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', ROWS, reading(5)));
    await visible();
    expect(page()!.textContent).toContain(SCAN(5));
    expect(tools()[0].querySelector('table')).not.toBeNull();
    expect(tools()[1].textContent).not.toContain(EMPTY_RANGE);
  });

  it('asks for the days again when another read has finished, and not otherwise', async () => {
    const done = (finishedAt: string) => ({ scan: { state: 'idle' as const, filesLeft: 0, finishedAt } });
    answers['/api/usage/summary'] = ok(summary(done(T1)));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', [], done(T1)));
    await open('?tab=usage');
    await visible();
    expect(daysAsked()).toBe(1);
    answers['/api/usage/summary'] = ok(summary(done(T2)));
    answers['/api/usage?days=30'] = ok(range(30, '2026-11-27', ROWS, done(T2)));
    await visible();
    expect(daysAsked()).toBe(2);
    expect(tools()[0].querySelector('table')).not.toBeNull();
  });

  it('the controls stay when the summary never answered and a new range fails', async () => {
    answers['/api/usage/summary'] = { status: 500, body: {} };
    answers['/api/usage?days=7'] = { status: 500, body: {} };
    answers['/api/usage?days=30'] = { status: 500, body: {} };
    await open('?tab=usage');
    expect(button(RANGE_LABEL[7])).toBeDefined();
    await click(button(RANGE_LABEL[7])!);
    expect(page()!.textContent).toContain(LOAD_FAILED);
    expect(button(RANGE_LABEL[7])!.getAttribute('aria-pressed')).toBe('true');
    expect(button(RANGE_LABEL[30])).toBeDefined();
  });

  it('shows its title, and asks nothing about usage, before the office has answered', async () => {
    delete answers['/api/office'];
    await open('?tab=usage');
    expect(page()!.textContent).toBe(PAGE_TITLE);
    expect(urls.filter((u) => u.startsWith('/api/usage'))).toEqual([]);
  });

  it('the summary is asked again when the home page is opened from a section without usage', async () => {
    await open('?tab=monitor');
    const asked = () => urls.filter((u) => u === '/api/usage/summary').length;
    expect(asked()).toBe(1);
    await visible();
    expect(asked()).toBe(1);
    await click(button(MENU_LABEL.home)!);
    expect(asked()).toBe(2);
  });
});
