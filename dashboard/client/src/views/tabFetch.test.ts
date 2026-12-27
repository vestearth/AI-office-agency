// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionKind, GateView, ReleaseLadderResponse, ReleaseLadderTask, ReviewModelResponse, RunSummary } from '../../../shared/types';
import { RELEASE_LADDER, RUNG_LABEL } from '../../../shared/releaseLadder';
import App, { toFrameMenu } from '../App';
import { frameMenu } from '../officeMenu';
import { navigateTo } from '../navigation';
import { FRAME_LABEL, MENU_LABEL } from '../home/homeText';
import { INSIGHTS_REFRESH_EVENT } from '../dashboardStream';
import { ACTION_ORDER } from './actionOrder';
import { CommandView, resetCommandViewCache } from './CommandView';
import { clearReleaseIndexCache } from './ReleaseCard';
import { resetReviewViewCache, ReviewView } from './ReviewView';
import { FlowView } from './FlowView';
import { GatesCard } from './GatesCard';
import { ReleaseLadderView } from './ReleaseLadderView';

const TASK_ID = 'TASK-SPAR-35';

type Call = {
  url: string;
  signal: AbortSignal | null;
  settled: boolean;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

let calls: Call[] = [];
let root: Root | null = null;
let el: HTMLDivElement | null = null;

function callsTo(path: string): Call[] {
  return calls.filter((call) => call.url.split('?')[0] === path);
}

function expectAborted(path: string) {
  const matching = callsTo(path);
  expect(matching.length, path).toBeGreaterThan(0);
  for (const call of matching) {
    expect(call.signal, path).not.toBeNull();
    expect(call.signal?.aborted, path).toBe(true);
  }
}

function reviewBody(): ReviewModelResponse {
  const actionCounts = Object.fromEntries(ACTION_ORDER.map((kind) => [kind, 0])) as Record<ActionKind, number>;
  actionCounts.workflow_exception = 1;
  return {
    generatedAt: '2026-10-23T00:00:00.000Z',
    total: 1,
    needsReviewCount: 0,
    actionCount: 1,
    actionCounts,
    reviews: [{
      taskId: TASK_ID,
      title: 'Keep the queue',
      phase: 'assigned',
      verdict: null,
      inReviewQueue: false,
      verdictNeedsAttention: false,
      needsReview: false,
      requiresAction: true,
      actionKind: 'workflow_exception',
      actionReason: 'blocked',
      recommendedAction: 'Inspect task',
      decisionPending: false,
      statusUpdatedAt: '2026-10-23T00:00:00.000Z',
      lastReviewedAt: null,
      confidence: null,
      issueCounts: { error: 0, warning: 0, suggestion: 0 },
      riskLevel: 'none',
      latestDecision: null,
      idle: null,
      lastTransition: null,
      debugRounds: 0,
      debugEntry: null,
      waitsOn: [],
      isReleaseTrain: false,
    }],
  };
}

function runsBody(): RunSummary[] {
  return [{ id: TASK_ID, title: 'Keep the queue', status: 'running', runPath: `runs/${TASK_ID}` }];
}

function mount(node: React.ReactNode) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => { root?.render(node); });
}

function unmount() {
  act(() => { root?.unmount(); });
  el?.remove();
  root = null;
  el = null;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  calls = [];
  resetCommandViewCache();
  resetReviewViewCache();
  clearReleaseIndexCache();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('dashboard_token', '');
  vi.stubGlobal('prompt', () => '');
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let resolvePromise!: (value: unknown) => void;
    let rejectPromise!: (error: unknown) => void;
    const done = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    const call: Call = {
      url,
      signal: init?.signal ?? null,
      settled: false,
      resolve: (value) => {
        if (call.settled) return;
        call.settled = true;
        resolvePromise(value);
      },
      reject: (error) => {
        if (call.settled) return;
        call.settled = true;
        rejectPromise(error);
      },
    };
    call.signal?.addEventListener('abort', () => {
      call.reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
    calls.push(call);
    return done.then((json) => new Response(JSON.stringify(json ?? null), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
  });
});

afterEach(() => {
  if (root) unmount();
  vi.unstubAllGlobals();
});

describe('CommandView fetch lifecycle', () => {
  const paths = ['/api/review', '/api/runs', '/api/analytics/flow', '/api/launch/active', '/api/launch/chains'];

  it('aborts command fetches when Operations leaves the screen', () => {
    mount(createElement(CommandView));
    unmount();
    for (const path of paths) expectAborted(path);
  });

  it('aborts the in-flight command fetch when Operations reloads', async () => {
    mount(createElement(CommandView));
    const first = callsTo('/api/review');
    expect(first).toHaveLength(1);
    await act(async () => {
      window.dispatchEvent(new Event('dashboard:refresh'));
    });
    expect(first[0]?.signal?.aborted).toBe(true);
    const next = callsTo('/api/review');
    expect(next.length).toBeGreaterThan(1);
    expect(next.at(-1)?.signal?.aborted).toBe(false);
    expect(document.body.textContent).toContain('Loading command center');
    expect(document.body.textContent).not.toContain('Failed to load');
    expect(document.body.textContent).not.toContain('No tasks.');
  });

  it('paints the previous Operations queue on re-entry without loading', async () => {
    mount(createElement(CommandView));
    const review = callsTo('/api/review')[0];
    const runs = callsTo('/api/runs')[0];
    const flow = callsTo('/api/analytics/flow')[0];
    expect(review && runs && flow).toBeTruthy();
    await act(async () => {
      review?.resolve(reviewBody());
      runs?.resolve(runsBody());
      flow?.resolve(null);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('.queue .row')?.textContent).toContain('SPAR-35');
    unmount();
    mount(createElement(CommandView));
    expect(document.body.textContent).not.toContain('Loading command center');
    expect(document.querySelector('.queue .row')?.textContent).toContain('SPAR-35');
  });
});

describe('ReviewView fetch lifecycle', () => {
  it('aborts the Action Center fetch when Attention leaves the screen', () => {
    mount(createElement(ReviewView));
    unmount();
    expectAborted('/api/review');
    expectAborted('/api/reports/release-ladder');
  });

  it('aborts the in-flight Action Center fetch when Attention reloads', async () => {
    mount(createElement(ReviewView));
    const firstReview = callsTo('/api/review');
    const firstLadder = callsTo('/api/reports/release-ladder');
    expect(firstReview).toHaveLength(1);
    expect(firstLadder).toHaveLength(1);
    await act(async () => {
      window.dispatchEvent(new Event('dashboard:refresh'));
    });
    expect(firstReview[0]?.signal?.aborted).toBe(true);
    expect(firstLadder[0]?.signal?.aborted).toBe(true);
    expect(callsTo('/api/review').at(-1)?.signal?.aborted).toBe(false);
    expect(document.body.textContent).toContain('Loading Action Center');
    expect(document.body.textContent).not.toContain('Failed to load Action Center');
  });

  it('paints the previous Attention list on re-entry without loading', async () => {
    mount(createElement(ReviewView));
    const review = callsTo('/api/review')[0];
    expect(review).toBeTruthy();
    await act(async () => {
      review?.resolve(reviewBody());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('.action-table tbody tr')?.textContent).toContain(TASK_ID);
    unmount();
    mount(createElement(ReviewView));
    expect(document.body.textContent).not.toContain('Loading Action Center');
    expect(document.querySelector('.action-table tbody tr')?.textContent).toContain(TASK_ID);
  });
});

describe('FlowView fetch lifecycle', () => {
  it('aborts the flow fetch when Insights leaves the screen', () => {
    mount(createElement(FlowView));
    unmount();
    expectAborted('/api/analytics/flow');
  });

  it('aborts the in-flight flow fetch when Insights reloads', async () => {
    mount(createElement(FlowView));
    const first = callsTo('/api/analytics/flow');
    expect(first).toHaveLength(1);
    await act(async () => {
      window.dispatchEvent(new Event(INSIGHTS_REFRESH_EVENT));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(first[0]?.signal?.aborted).toBe(true);
    expect(callsTo('/api/analytics/flow').length).toBeGreaterThan(1);
    expect(callsTo('/api/analytics/flow').at(-1)?.signal?.aborted).toBe(false);
    expect(document.body.textContent).not.toContain('Could not load flow insights');
    await flush();
  });
});

describe('Insights refresh on runs.changed', () => {
  it.each([
    ['Flow', '?tab=analytics', '/api/analytics/flow'],
    ['Readiness', '?tab=analytics&view=readiness', '/api/reports/release-ladder'],
  ])('starts %s before the shared requests finish', async (_view, search, endpoint) => {
    const url = window.location.href;
    const source = new EventTarget();
    const close = vi.fn();
    vi.stubGlobal('EventSource', function () { return Object.assign(source, { close }); });
    const notify = () => source.dispatchEvent(new MessageEvent('runs.changed', {
      data: JSON.stringify({ type: 'runs.changed', events: ['change'], paths: ['runs/status.yaml'] }),
    }));
    const sharedRefresh = vi.fn();
    window.addEventListener('dashboard:refresh', sharedRefresh);
    window.history.replaceState(null, '', search);
    try {
      mount(createElement(App));
      // The office answers with every menu switch on, so Readiness is offered.
      callsTo('/api/office')[0].resolve({ projects: [], menu: { release: true, knowledge: true, signals: true, usage: false }, links: [], problems: [] });
      await flush();
      const initial = callsTo(endpoint)[0];
      expect(initial).toBeDefined();

      act(() => { notify(); });
      const sharedRequests = ['/api/health', '/api/runs', '/api/review'].map((path) => callsTo(path).at(-1)!);
      expect(sharedRequests.every((call) => !call.settled)).toBe(true);
      expect(sharedRefresh).not.toHaveBeenCalled();
      expect(callsTo(endpoint)).toHaveLength(2);
      expect(initial.signal?.aborted).toBe(true);

      const firstRefresh = callsTo(endpoint)[1];
      act(() => { notify(); });
      expect(firstRefresh.signal?.aborted).toBe(true);
      expect(callsTo(endpoint)).toHaveLength(3);

      for (const call of sharedRequests) call.reject(new Error('Shared request failed'));
      await flush();
      expect(sharedRefresh).toHaveBeenCalledOnce();
      expect(callsTo(endpoint)).toHaveLength(3);
      unmount();
      expect(callsTo(endpoint)[2].signal?.aborted).toBe(true);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('dashboard:refresh', sharedRefresh);
      window.history.replaceState(null, '', url);
    }
  });
});

describe('Office settings that could not be loaded', () => {
  it('keeps the link to a page, says so in the header, and asks again on Retry and on a run change', async () => {
    const url = window.location.href;
    const source = new EventTarget();
    vi.stubGlobal('EventSource', function () { return Object.assign(source, { close: vi.fn() }); });
    window.history.replaceState(null, '', '?tab=knowledge');
    const knowledgeOffice = { name: 'Example Office', projects: [], menu: { release: false, knowledge: true, signals: false, usage: false }, links: [], problems: [] };
    const issue = () => document.querySelector('.app-health-issue')?.textContent ?? '';
    try {
      mount(createElement(App));
      callsTo('/api/office')[0].reject(new Error('office down'));
      await flush();
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('knowledge');
      expect(issue()).toContain('Office settings: could not be loaded');

      act(() => { document.querySelector<HTMLButtonElement>('.app-health-retry')!.click(); });
      expect(callsTo('/api/office')).toHaveLength(2);
      callsTo('/api/office')[1].resolve(knowledgeOffice);
      await flush();
      expect(issue()).not.toContain('Office settings');
      expect(document.querySelector('.app-health-retry')).toBeNull();
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('knowledge');
      // The frame's menu: Knowledge is a child of More, so open the sheet to see the active entry.
      act(() => { document.querySelector<HTMLButtonElement>('.frame-menu [aria-expanded]')!.click(); });
      expect(document.querySelector('.frame-sheet [aria-current="page"]')?.textContent).toBe(MENU_LABEL.knowledge);

      act(() => {
        source.dispatchEvent(new MessageEvent('runs.changed', { data: JSON.stringify({ type: 'runs.changed', events: ['change'], paths: ['runs/status.yaml'] }) }));
      });
      expect(callsTo('/api/office')).toHaveLength(3);
    } finally {
      unmount();
      window.history.replaceState(null, '', url);
    }
  });
});

describe('Acceptance evidence on the dashboard', () => {
  const reason = 'Not run as a staging QA pass. The copy is already on production: the deployed image and served assets match.';
  const record = { actor: 'reviewer', reason, evidenceRefs: ['ev-003', 'ev-004'] };
  const ran = { by: 'claude', ref: 'ev-003, ev-004' };

  it('puts the production exception in the visible Readiness summary with a disclosure for the evidence', async () => {
    const task: ReleaseLadderTask = {
      id: 'TASK-VS-1', title: 'Example', status: 'completed', highest: 'staging_acceptance',
      rungs: {
        implementation_verification: { status: 'pass', ran: null, grant: null },
        deploy_staging: { status: 'pass', ran: null, grant: null },
        staging_acceptance: { status: 'pass', ran, grant: null, record },
        deploy_production: { status: 'absent', ran: null, grant: null },
        production_acceptance: { status: 'absent', ran: null, grant: null },
      },
      closureApprovedBy: 'Earth', extra: [], waitingOnProd: false, noProdGates: true, unreadable: null,
      carries: [], carriedBy: [], pendingTrains: [],
    };
    const body: ReleaseLadderResponse = {
      generatedAt: '2026-12-01T00:00:00Z',
      ladder: RELEASE_LADDER.map((rung) => ({ rung, label: RUNG_LABEL[rung] })),
      products: [{
        id: 'vs', name: 'VerifySlip', taskPrefix: 'VS', taskPrefixes: ['VS'],
        counts: {
          byHighest: { none: 0, implementation_verification: 0, deploy_staging: 0, staging_acceptance: 1, deploy_production: 0, production_acceptance: 0 },
          waitingOnProd: 0, noProdGates: 1, unreadable: 0, noGates: 0, trains: 0, aborted: 0,
        },
        tasks: [task], noGates: [], unblockedByProdRun: [],
      }],
    };
    mount(createElement(ReleaseLadderView));
    callsTo('/api/reports/release-ladder')[0].resolve(body);
    await flush();
    const complete = document.querySelector<HTMLButtonElement>('.ladder-proven-toggle button')!;
    act(() => complete.click());
    expect(document.querySelector('th:nth-child(4)')?.textContent).toBe('Staging acceptance gate');
    const disclosure = document.querySelector<HTMLDetailsElement>('.ladder-acceptance')!;
    expect(disclosure.open).toBe(false);
    expect(disclosure.querySelector('summary')?.textContent).toMatch(/Not run as a staging QA pass.*production/);
    expect(disclosure.textContent).toContain('Evidence refs: ev-003, ev-004');
  });

  it('shows the recorded reason and separates the check from human closure in Completion Gates', () => {
    const onOpenEvidence = vi.fn();
    const view: GateView = {
      readable: true, problem: null, finishedPhase: 'done', ledgerReadable: true, closureApprovedBy: 'Earth',
      summary: { total: 1, resolved: 1, passable: 0, byStatus: { pass: 1 } },
      gates: [{
        name: 'staging_acceptance', status: 'pass', resolved: true, waitsOn: [], requiresAuthorization: null,
        grant: null, grantValidUntil: null, requiresRecord: true, ran, passable: false,
        unresolvedReason: null, detail: 'ran: claude ev-003, ev-004', record,
      }],
    };
    mount(createElement(GatesCard, { view, onOpenEvidence }));
    const card = document.querySelector('.gates-card')!;
    expect(card.textContent).toContain(reason);
    expect(card.textContent).toContain('Gate recorded by: reviewer · Check by: claude');
    expect(card.textContent).toContain('Closure approved by: Earth');
    act(() => card.querySelector('button')!.click());
    expect(onOpenEvidence).toHaveBeenCalledOnce();
  });
});

it('shows pending requirements and opens the source for the selected gate', () => {
  const openTimeline = vi.fn();
  const openStatus = vi.fn();
  const view: GateView = {
    readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
    summary: { total: 2, resolved: 0, passable: 0, byStatus: { pending: 2 } },
    gates: [{
      name: 'deploy_production', status: 'pending', resolved: false, waitsOn: [],
      requiresAuthorization: 'deploy_production', grant: 'missing', grantValidUntil: null,
      requiresRecord: true, ran: null, passable: false, unresolvedReason: null,
      detail: 'waits for a deploy_production grant',
      pendingReason: 'The production deploy ran from the release tips.',
    }, {
      name: 'production_acceptance', status: 'pending', resolved: false,
      waitsOn: ['deploy_production (pending)'], requiresAuthorization: null, grant: null, grantValidUntil: null,
      requiresRecord: true, ran: null, passable: false, unresolvedReason: null,
      detail: 'waits on deploy_production (pending)',
      pendingReason: 'The carried changes are observed working in production.',
    }],
  };
  mount(createElement(GatesCard, {
    view,
    sourceForGate: (name: string) => name === 'deploy_production'
      ? { label: 'View in Timeline', open: openTimeline }
      : { label: 'Open status.yaml', open: openStatus },
  }));
  const [deploy, acceptance] = document.querySelectorAll('.gate-item');
  expect(deploy.textContent).toContain('waits for a deploy_production grant');
  expect(deploy.textContent).toContain('The production deploy ran from the release tips.');
  expect(acceptance.textContent).toContain('waits on deploy_production (pending)');
  expect(acceptance.textContent).toContain('The carried changes are observed working in production.');
  act(() => deploy.querySelector('button')!.click());
  expect(openTimeline).toHaveBeenCalledOnce();
  expect(openStatus).not.toHaveBeenCalled();
  act(() => acceptance.querySelector('button')!.click());
  expect(openStatus).toHaveBeenCalledOnce();
});

describe('Home data is requested only while the home page is open', () => {
  const stubStream = () => vi.stubGlobal('EventSource', function () { return Object.assign(new EventTarget(), { close: vi.fn() }); });
  const withUrl = async (search: string, body: () => Promise<void>) => {
    const url = window.location.href;
    stubStream();
    window.history.replaceState(null, '', search || window.location.pathname);
    try { await body(); } finally { unmount(); window.history.replaceState(null, '', url); }
  };

  it('opening at ?tab=monitor sends no /api/home request', async () => {
    await withUrl('?tab=monitor', async () => {
      mount(createElement(App));
      await flush();
      expect(callsTo('/api/home')).toHaveLength(0);
    });
  });

  it('opening with no tab sends one, and going from monitor to home sends one', async () => {
    await withUrl('', async () => {
      mount(createElement(App));
      await flush();
      expect(callsTo('/api/home')).toHaveLength(1);
    });
    calls = [];
    await withUrl('?tab=monitor', async () => {
      mount(createElement(App));
      await flush();
      expect(callsTo('/api/home')).toHaveLength(0);
      act(() => { navigateTo('home'); });
      await flush();
      expect(callsTo('/api/home')).toHaveLength(1);
    });
  });
});

describe('External links in the frame menu', () => {
  const view = (links: { id: string; label: string; href: string }[]) => ({
    name: 'Example Office', projects: [], menu: { release: false, knowledge: false, signals: false, usage: false }, links, problems: [],
  });
  const links = [
    { id: 'bad', label: 'Plain', href: 'http://example.test/plain' },
    { id: 'good', label: 'Docs', href: 'https://example.test/docs' },
  ];

  it('keeps an https link under More and leaves out any other', () => {
    const office = view(links);
    const more = toFrameMenu(frameMenu(office), { top: 'more', child: null }, office, () => {}).find((i) => i.id === 'more')!;
    const external = more.children.filter((c) => c.href !== null);
    expect(external.map((c) => [c.label, c.href])).toEqual([['Docs', 'https://example.test/docs']]);
  });

  it('draws it as a new-tab link named with the new-tab note', async () => {
    const url = window.location.href;
    vi.stubGlobal('EventSource', function () { return Object.assign(new EventTarget(), { close: vi.fn() }); });
    window.history.replaceState(null, '', window.location.pathname);
    try {
      mount(createElement(App));
      callsTo('/api/office')[0].resolve(view(links));
      await flush();
      act(() => { document.querySelector<HTMLButtonElement>('.frame-menu [aria-expanded]')!.click(); });
      const anchors = [...document.querySelectorAll<HTMLAnchorElement>('.frame-sheet a')];
      expect(anchors).toHaveLength(1);
      expect(anchors[0].getAttribute('aria-label')).toBe(`Docs (${FRAME_LABEL.newTab})`);
      expect(anchors[0].getAttribute('target')).toBe('_blank');
      expect(anchors[0].getAttribute('rel')).toBe('noopener noreferrer');
      expect(anchors[0].textContent).toBe('Docs');
    } finally {
      unmount();
      window.history.replaceState(null, '', url);
    }
  });
});

describe('Frame behaviour', () => {
  const sourceOf = () => {
    const source = new EventTarget();
    vi.stubGlobal('EventSource', function () { return Object.assign(source, { close: vi.fn() }); });
    return source;
  };
  const office = { name: 'Example Office', projects: [], menu: { release: false, knowledge: true, signals: false, usage: false }, links: [], problems: [] };
  const inFrame = async (search: string, body: (source: EventTarget) => Promise<void>) => {
    const url = window.location.href;
    const source = sourceOf();
    window.history.replaceState(null, '', search || window.location.pathname);
    try { await body(source); } finally { unmount(); window.history.replaceState(null, '', url); }
  };

  it('a runs.changed event on Monitor sends no /api/home request', async () => {
    await inFrame('?tab=monitor', async (source) => {
      mount(createElement(App));
      await flush();
      act(() => {
        source.dispatchEvent(new MessageEvent('runs.changed', { data: JSON.stringify({ type: 'runs.changed', events: ['change'], paths: ['runs/status.yaml'] }) }));
      });
      await flush();
      expect(callsTo('/api/home')).toHaveLength(0);
    });
  });

  it('a failed /api/home shows four cards with a dash and no busy marker', async () => {
    await inFrame('', async () => {
      mount(createElement(App));
      await flush();
      expect(document.querySelectorAll('.frame-counts [aria-busy="true"]')).toHaveLength(4);
      callsTo('/api/home')[0].reject(new Error('down'));
      await flush();
      expect(document.querySelectorAll('.frame-count')).toHaveLength(4);
      expect([...document.querySelectorAll('.frame-count-num')].map((n) => n.textContent)).toEqual(['\u2013', '\u2013', '\u2013', '\u2013']);
      expect(document.querySelectorAll('.frame-counts [aria-busy]')).toHaveLength(0);
      expect(document.querySelectorAll('.frame-count-sub')).toHaveLength(0);
    });
  });

  it('a choice in the More sheet puts focus back on the More button and closes the sheet', async () => {
    await inFrame('', async () => {
      mount(createElement(App));
      callsTo('/api/office')[0].resolve(office);
      await flush();
      const more = document.querySelector<HTMLButtonElement>('.frame-menu [aria-expanded]')!;
      act(() => { more.click(); });
      act(() => { document.querySelector<HTMLButtonElement>('.frame-sheet button')!.click(); });
      expect(document.querySelector('.frame-sheet')).toBeNull();
      expect(document.activeElement).toBe(more);
    });
  });

  it('the sheet closes when Tab leaves it', async () => {
    await inFrame('', async () => {
      mount(createElement(App));
      callsTo('/api/office')[0].resolve(office);
      await flush();
      act(() => { document.querySelector<HTMLButtonElement>('.frame-menu [aria-expanded]')!.click(); });
      const item = document.querySelector<HTMLButtonElement>('.frame-sheet button')!;
      item.focus();
      item.blur();
      act(() => { item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); });
      await flush();
      expect(document.querySelector('.frame-sheet')).toBeNull();
    });
  });

  it('the tab title is the office name, and a missing name keeps the existing title', async () => {
    await inFrame('', async () => {
      document.title = 'Existing';
      mount(createElement(App));
      callsTo('/api/office')[0].resolve({ ...office, name: '' });
      await flush();
      expect(document.title).toBe('Existing');
    });
    calls = [];
    await inFrame('', async () => {
      document.title = 'Existing';
      mount(createElement(App));
      callsTo('/api/office')[0].resolve(office);
      await flush();
      expect(document.title).toBe('Example Office');
    });
  });
});
