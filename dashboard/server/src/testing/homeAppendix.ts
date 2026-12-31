import type { TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
import type { GateView, ReviewSummary, RunPhase, WaitsOnEntry } from '@shared/types';
import type { HomeFacts } from '../services/homeGroups';
import type { ReviewScanRow } from '../services/reviewModel';

// Test support (excluded from the build): the 28 open tasks of the design's appendix A
// (26 Dec) under made-up names, shared by the home groups, questions and service tests.

export const APPENDIX_NOW = new Date('2026-12-26T05:00:00Z');
export const APPENDIX_PROJECTS: ProjectSettings[] = [
  { name: 'Alpha', prefixes: ['AL'], repos: [], readOnlyRepos: [], releaseBranches: [] },
  { name: 'Beta', prefixes: ['BE'], repos: [], readOnlyRepos: [], releaseBranches: ['main', 'staging', 'prod'] },
];
interface Row { id: string; phase: RunPhase; last: string; waits?: WaitsOnEntry[]; train?: boolean; awaiting?: string; check?: string; hold?: boolean }
const A = (n: number) => `TASK-AL-${n}`; const B = (n: number) => `TASK-BE-${n}`;
export const APPENDIX_ROWS: Row[] = [
  { id: A(101), phase: 'blocked', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'prod_run' }] },
  { id: A(102), phase: 'blocked', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'aws_permission' }] },
  { id: A(103), phase: 'blocked', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'prod_run' }] },
  { id: A(104), phase: 'blocked', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'aws_permission' }] },
  { id: A(105), phase: 'assigned', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'qa' }] },
  { id: A(106), phase: 'in_review', last: '2026-10-14T06:36:15Z' },
  { id: A(107), phase: 'blocked', last: '2026-10-15T01:24:24Z', waits: [{ kind: 'prod_run', ref: A(108) }] },
  { id: A(108), phase: 'blocked', last: '2026-11-13T04:59:00Z', waits: [{ kind: 'prod_run' }], train: true, awaiting: 'deploy_production' },
  { id: A(109), phase: 'in_review', last: '2026-10-23T17:02:00Z' },
  { id: A(110), phase: 'assigned', last: '2026-10-16T09:39:38Z', waits: [{ kind: 'operator_approval' }, { kind: 'prod_run', ref: A(108) }], train: true, awaiting: 'deploy_production' },
  { id: A(111), phase: 'pending', last: '2026-11-12T19:09:35Z', waits: [{ kind: 'operator_approval' }] },
  { id: A(112), phase: 'pending', last: '2026-11-12T18:57:43Z' },
  { id: A(113), phase: 'pending', last: '2026-11-28T06:06:10Z' },
  { id: B(201), phase: 'assigned', last: '2026-11-12T16:57:40Z', waits: [{ kind: 'external' }] },
  { id: B(202), phase: 'assigned', last: '2026-12-08T18:47:00Z' },
  { id: B(203), phase: 'assigned', last: '2026-12-18T08:52:20Z' },
  { id: B(204), phase: 'assigned', last: '2026-12-18T04:19:37Z', awaiting: 'deploy_staging' },
  { id: B(205), phase: 'assigned', last: '2026-12-20T20:38:17Z' },
  { id: B(206), phase: 'assigned', last: '2026-12-18T13:54:29Z' },
  { id: B(207), phase: 'pending', last: '2026-12-22T15:04:59Z', check: '2026-12-28T03:30:00Z' },
  { id: B(208), phase: 'pending', last: '2026-12-24T18:32:29Z' },
  { id: B(209), phase: 'assigned', last: '2026-12-22T03:51:34Z' },
  { id: B(210), phase: 'assigned', last: '2026-12-22T03:56:08Z' },
  { id: B(211), phase: 'assigned', last: '2026-12-22T04:30:19Z' },
  { id: B(212), phase: 'pending', last: '2026-12-22T08:55:27Z' },
  { id: B(213), phase: 'pending', last: '2026-12-24T18:32:30Z' },
  { id: B(214), phase: 'pending', last: '2026-12-22T12:24:03Z', awaiting: 'deploy_staging' },
  { id: B(215), phase: 'assigned', last: '2026-12-22T14:15:36Z', awaiting: 'deploy_staging', check: '2027-01-25', hold: true },
];
export const APPENDIX_REACHED = [203, 204, 205, 206, 207, 208, 209, 210, 211, 212, 213].map(B);

/** One HomeFacts per row; whatever a row does not name is empty. */
export function appendixFacts(): HomeFacts[] {
  return APPENDIX_ROWS.map((row) => ({
    taskId: row.id,
    title: `Task ${row.id.match(/\d+$/)![0]}`,
    project: row.id.startsWith('TASK-AL-') ? 'Alpha' : 'Beta',
    phase: row.phase,
    unreadable: false,
    waits: row.waits ?? [],
    isTrain: row.train ?? false,
    blockedOn: [],
    hold: row.hold ? { reason: 'set aside', by: 'operator', at: row.last } : null,
    checkAfter: row.check ? { at: row.check, what: 'check' } : null,
    hasReviewerOutput: false,
    decisionPending: false,
    awaitingGrant: row.awaiting ? [{ gate: row.awaiting, action: row.awaiting, pendingReason: null }] : [],
    prodGrant: row.train ? 'missing' : 'none',
    lastHistoryAt: new Date(row.last).toISOString(),
    question: null,
    answered: null, lastMove: null,
  }));
}

/** The tasks whose code the reach check found on prod. */
export function appendixReach(): Map<string, TaskReach> {
  return new Map(APPENDIX_REACHED.map((id): [string, TaskReach] => [
    id, { state: 'reached', destination: 'prod', repos: ['svc-beta'], detail: 'on prod', fetchedAt: null, sources: { recorded: 1, pulls: 0, named: 0 } },
  ]));
}

/** A summary with the fields the home view reads; every other field is empty. */
function summaryOf(row: Row): ReviewSummary {
  return {
    taskId: row.id, title: `Task ${row.id.match(/\d+$/)![0]}`, phase: row.phase,
    verdict: null, inReviewQueue: false, verdictNeedsAttention: false, needsReview: false,
    requiresAction: false, actionKind: null, actionReason: null, recommendedAction: null, decisionPending: false,
    statusUpdatedAt: null, lastReviewedAt: null, confidence: null, issueCounts: { error: 0, warning: 0, suggestion: 0 },
    riskLevel: 'none', latestDecision: null, idle: null, lastTransition: null, debugRounds: 0, debugEntry: null,
    waitsOn: (row.waits ?? []).map((wait) => ({ ...wait })), isReleaseTrain: row.train ?? false,
  };
}

/** One pending gate bound to the action, its grant missing and nothing else to wait on. */
function awaitingView(action: string): GateView {
  return {
    readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
    summary: { total: 1, resolved: 0, passable: 0, byStatus: { pending: 1 } },
    gates: [{
      name: action, status: 'pending', resolved: false, waitsOn: [], requiresAuthorization: action, grant: 'missing', grantValidUntil: null,
      requiresRecord: false, ran: null, passable: false, unresolvedReason: null, detail: '',
    }],
  };
}

/** The review model's scan of the same office: the 28 open tasks in order, then two closed ones. Fresh objects on every call. */
export function appendixScanRows(): ReviewScanRow[] {
  const closed: Row[] = [A(901), B(901)].map((id) => ({ id, phase: 'done', last: '2026-12-20T03:00:00Z' }));
  return [...APPENDIX_ROWS, ...closed].map((row) => ({
    summary: summaryOf(row),
    status: {
      task_id: row.id,
      phase: row.phase,
      history: [{ agent: 'dev', phase: `created -> ${row.phase}`, at: row.last }],
      ...(row.hold ? { hold: { reason: 'set aside', by: 'operator', at: row.last } } : {}),
      ...(row.check ? { check_after: { at: row.check, what: 'check' } } : {}),
    },
    statusProblem: null,
    gateView: row.awaiting ? awaitingView(row.awaiting) : null,
    hasReviewerOutput: false,
  }));
}
