// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeAgent } from '../../../shared/home';
import { ZERO_TOKENS, type QuotaWindow, type ToolQuota, type ToolSummary } from '../../../shared/usage';
import AgentStrip from '../home/AgentStrip';
import { NAV_EVENT, type NavDetail } from '../navigation';
import UsageCard from './UsageCard';
import { ENABLE_HINT, ENABLE_WHERE, QUOTA_STATE, RESET_DONE, STALE, TOOL_LABEL, quotaStateText, todayLine } from './usageText';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TZ = 'Asia/Bangkok';
let root: Root;
let el: HTMLDivElement;

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => { root.unmount(); });
  el.remove();
  vi.useRealTimers();
});

const render = (node: ReactElement) => act(() => { root.render(node); });
const window5h = (over: Partial<QuotaWindow> = {}): QuotaWindow => ({ kind: 'five_hour', minutes: 300, usedPercent: 42.4, resetsAt: null, reset: false, ...over });
const summary = (quota: Partial<ToolQuota> = {}, tool: ToolSummary['tool'] = 'claude'): ToolSummary => ({
  tool, quota: { state: 'ok', plan: null, readAt: null, windows: [], detail: null, ...quota }, today: { ...ZERO_TOKENS, input: 1200, cacheRead: 9_000_000 },
});
const card = (usage: ToolSummary, link = false) => createElement(UsageCard, { usage, timeZone: TZ, link });
const bar = () => el.querySelector<HTMLElement>('[role="progressbar"]');

const AGENT: HomeAgent = {
  operator: 'claude', last30: { rows: 4, tasks: 2 },
  recent: [{ at: '2026-12-26T01:00:00Z', taskId: 'TASK-AL-2', title: 'Build the list', open: true, action: 'moved' }],
};

describe('usage card', () => {
  it('a window shows its bar, its number and its name', () => {
    render(card(summary({ windows: [window5h()] })));
    expect(bar()!.getAttribute('aria-valuenow')).toBe('42');
    expect(bar()!.getAttribute('aria-valuemin')).toBe('0');
    expect(bar()!.getAttribute('aria-valuemax')).toBe('100');
    expect(bar()!.getAttribute('aria-label')).toBe('Claude Code 5 ชม.');
    expect(el.textContent).toContain('42%');
    expect(el.textContent).toContain(todayLine(1200));
  });

  it('a window that has reset says so and has no bar', () => {
    render(card(summary({ windows: [window5h({ usedPercent: null, reset: true, resetsAt: '2026-12-26T01:00:00Z' })] })));
    expect(el.textContent).toContain(RESET_DONE);
    expect(el.textContent).not.toContain('%');
    expect(bar()).toBeNull();
  });

  it('a window over its limit keeps the real number and caps only the bar', () => {
    render(card(summary({ windows: [window5h({ usedPercent: 140 })] })));
    expect(bar()!.getAttribute('aria-valuenow')).toBe('100');
    expect((bar()!.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect(bar()!.querySelector('.usage-full')).not.toBeNull();
    expect(el.textContent).toContain('140%');
  });

  it('a reading older than six hours is marked old', () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') });
    render(card(summary({ readAt: '2026-12-26T05:00:00Z' })));
    expect(el.textContent).toContain(STALE);
    render(card(summary({ readAt: '2026-12-26T11:00:00Z' })));
    expect(el.textContent).not.toContain(STALE);
  });

  it('the quota rows of an old reading are dimmed, the label that says so is not', () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') });
    render(card(summary({ readAt: '2026-12-26T05:00:00Z', windows: [window5h()] })));
    expect(bar()!.closest('.usage-old')).not.toBeNull();
    expect(el.querySelector('.usage-stale')!.closest('.usage-old')).toBeNull();
    render(card(summary({ readAt: '2026-12-26T11:00:00Z', windows: [window5h()] })));
    expect(el.querySelector('.usage-old')).toBeNull();
  });

  it('Codex without a reading does not speak of turning anything on', () => {
    render(card(summary({ state: 'not_set_up' }, 'codex')));
    expect(el.textContent).toContain(quotaStateText('codex', 'not_set_up'));
    expect(el.textContent).not.toContain(QUOTA_STATE.not_set_up);
  });

  it('Claude without quota collection points at the README as plain text, on the usage page only', () => {
    render(card(summary({ state: 'not_set_up' })));
    expect(el.textContent).toContain(QUOTA_STATE.not_set_up);
    expect(el.textContent).toContain(ENABLE_HINT);
    expect(ENABLE_HINT).toBe(`วิธีเปิด: ${ENABLE_WHERE}`);
    expect(el.querySelector('a')).toBeNull();
    render(card(summary({ state: 'not_set_up' }), true));
    expect(el.textContent).toContain(QUOTA_STATE.not_set_up);
    expect(el.textContent).not.toContain(ENABLE_WHERE);
  });

  it('an unreadable quota shows its detail, whole in the title', () => {
    render(card(summary({ state: 'unreadable', detail: 'bad json' }, 'grok')));
    expect(el.textContent).toContain(QUOTA_STATE.unreadable);
    expect(el.querySelector('[title="bad json"]')!.textContent).toBe('bad json');
  });

  it('as a link the whole card is one link; a plain click goes through the app, a modified one is left alone', () => {
    render(card(summary({ windows: [window5h()] }), true));
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toBe(el.firstElementChild);
    expect(links[0].getAttribute('href')).toBe('?tab=usage');
    const seen: NavDetail[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent<NavDetail>).detail);
    window.addEventListener(NAV_EVENT, listener);
    const click = (init: MouseEventInit): boolean => {
      let prevented = false;
      const after = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault(); };
      document.addEventListener('click', after);
      act(() => { links[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })); });
      document.removeEventListener('click', after);
      return prevented;
    };
    expect(click({ metaKey: true })).toBe(false);
    expect(click({ ctrlKey: true })).toBe(false);
    expect(click({ button: 1 })).toBe(false);
    expect(seen).toEqual([]);
    expect(click({})).toBe(true);
    window.removeEventListener(NAV_EVENT, listener);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tab: 'usage', run: null });
  });
});

describe('AI strip with usage', () => {
  const strip = (agents: HomeAgent[], tools: ToolSummary[] | null) =>
    createElement(AgentStrip, { agents, tools, timeZone: TZ, usageTimeZone: TZ, onOpen: () => {} });

  it('without usage data the strip is what it was before the feature', () => {
    render(strip([AGENT], null));
    // Written by the strip as it was before it knew about usage.
    expect(el.innerHTML).toBe(
      '<section class="home-lanes" aria-label="AI ทำอะไรล่าสุด"><article class="home-lane"><h2 class="home-lane-head"><b>claude</b><span>30 วันล่าสุด 4 บันทึก ใน 2 งาน</span></h2>'
      + '<ol class="home-lane-rows"><li><time datetime="2026-12-26T01:00:00Z">26 ธ.ค.</time><span class="home-lane-text">ย้ายไปขั้นถัดไป</span>'
      + '<button type="button" class="home-link home-lane-id" title="Build the list">AL-2</button></li></ol></article></section>',
    );
    render(strip([], null));
    expect(el.innerHTML).toBe('');
  });

  it('an agent lane gets the card of its tool, and a tool with no agent gets its own lane', () => {
    render(strip([AGENT], [summary(), summary({}, 'codex')]));
    const lanes = [...el.querySelectorAll('.home-lane')];
    expect(lanes).toHaveLength(2);
    expect(lanes[0].querySelector('.home-lane-head b')!.textContent).toBe('claude');
    expect(lanes[0].lastElementChild!.matches('a.usage-card')).toBe(true);
    expect(lanes[1].querySelector('.home-lane-head')!.textContent).toBe(TOOL_LABEL.codex);
    expect(lanes[1].querySelector('.home-lane-rows')).toBeNull();
    expect(lanes[1].querySelectorAll('a')).toHaveLength(1);
  });

  it('rows recorded as cursor show as grok, in one lane with the Grok Build card', () => {
    render(strip([{ ...AGENT, operator: 'cursor' }], [summary({}, 'grok')]));
    const lanes = [...el.querySelectorAll('.home-lane')];
    expect(lanes).toHaveLength(1);
    expect(lanes[0].querySelector('.home-lane-head b')!.textContent).toBe('grok');
    expect(lanes[0].querySelector('.home-lane-rows')).not.toBeNull();
    expect(lanes[0].lastElementChild!.matches('a.usage-card')).toBe(true);
    expect(el.textContent!.toLowerCase()).not.toContain('cursor');
  });
});
