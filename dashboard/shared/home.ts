// The home screen's groups of open tasks (GET /api/home). Runtime module, like
// waitKinds: server code imports HOME_GROUPS by relative path.
import type { WaitKind } from './waitKinds';

/** In the order the screen lists them. */
export const HOME_GROUPS = ['you', 'work', 'other', 'close', 'hold', 'quiet'] as const;
export type HomeGroup = (typeof HOME_GROUPS)[number];
export type HomeReasonCode =
  | 'hold' | 'operator' | 'prod_round' | 'check_due' | 'reached' | 'wait' | 'blocked_on' | 'review_wait'
  | 'prod_round_granted' | 'answer_recorded' | 'answered' | 'review_ready' | 'grant' | 'active' | 'quiet';
/** waitKind with operator and wait; ref with blocked_on (the open task) and operator (the task the wait names); gate with grant. */
export interface HomeReason { code: HomeReasonCode; waitKind?: WaitKind; ref?: string; gate?: string }
export type ReachState = 'reached' | 'not_reached' | 'unknown';
/** What was found in the clones, by where it came from: recorded = commits from gates; pulls = gate pull requests that brought a commit not already recorded (pull requests, not commits); named = commits naming the task not already counted above. */
export interface ReachSources { recorded: number; pulls: number; named: number }
/** `destination` lists the distinct destination branches of the repositories with evidence, sorted and joined with ", ". */
export interface TaskReach { state: ReachState; destination: string; repos: string[]; detail: string; fetchedAt: string | null; sources: ReachSources }
/** Why a home view has no reach: the check ran past its time limit, or threw. */
export type ReachProblem = 'timeout' | 'failed';
export interface HomeTask {
  taskId: string; shortId: string; title: string; project: string;
  group: HomeGroup; rule: 1 | 2 | 3 | 4 | 5 | 6 | 7; reason: HomeReason;
  /** Office calendar days since the latest history row that is real activity (hold, question, check, wait, carries, answer and gate bookkeeping rows are not); null when the task records no time at all. */
  idleDays: number | null;
  /** status.yaml cannot be read: still an open task (design 9.9). */
  unreadable: boolean;
  /** A step of this task is running, stopping, or queued to start: it does not change the group. */
  busy: boolean;
  /** The operator's latest answer (yes, continue or granted) when nothing real happened after it; else null. */
  answered: { answer: 'yes' | 'continue' | 'granted'; by: string; at: string } | null;
  /** The latest history row the agent strip counts: the tool that made it (lower case) and when; null when no row names a tool with a real time. */
  lastMove: { operator: string; at: string } | null;
  hold?: { reason: string; by: string; at: string };
  checkAfter?: { at: string; what: string; due: boolean };
  reach?: TaskReach;
}

export type HomeQuestionKind = 'grant' | 'review' | 'check_due' | 'general' | 'prod_round_no_train';
/** One question the operator has to answer; tasks that wait for the same answer share it. */
export interface HomeQuestion {
  /** Stable while its tasks stay the same: 'prod:<project>', 'ref:<TASK-ID>' or the task id. */
  id: string;
  kind: HomeQuestionKind; project: string; taskIds: string[];
  /** The longest idleDays among its tasks. */
  waitingDays: number | null;
  /** The recorded question; null when no task of the question recorded one (the client composes it, plan 3). */
  text: string | null; detail: string | null; textFrom: string | null;
  /** kind grant: what to grant, on which task. For a prod round these are the release trains only. */
  grantTargets: { taskId: string; gate: string; action: string; pendingReason: string | null }[];
  /** The date a member task was set to be checked, once it has passed, when the question is not itself kind check_due (then the date is in HomeTask.checkAfter); else null. */
  due: { at: string; what: string } | null;
  /** A prod-round task that also waits on the operator for something else. */
  alsoWaits: { taskId: string; kind: WaitKind }[];
}

export type AgentAction =
  | 'opened' | 'closed' | 'aborted' | 'sent_to_review' | 'moved' | 'review_recorded' | 'knowledge_recorded'
  | 'gate_passed' | 'gate_added' | 'gate_updated' | 'check_scheduled' | 'check_cleared'
  | 'wait_added' | 'wait_removed' | 'held' | 'released' | 'question_set' | 'question_cleared' | 'updated';
/** One recorded history row of an AI tool; recorded history, not live. */
export interface HomeAgentMove { at: string; taskId: string; title: string; open: boolean; action: AgentAction; detail?: string }
export interface HomeAgent { operator: string; recent: HomeAgentMove[]; last30: { rows: number; tasks: number } }
/** One office calendar day of the twelve-week grid. */
export interface HomeDay { date: string; opened: number; closed: number }

/** GET /api/home: everything the home screen shows, built from one scan of the runs. */
export interface HomeResponse {
  generatedAt: string; timezone: string;
  openTotal: number;
  counts: Record<HomeGroup, { tasks: number; oldestDays: number | null }>;
  tasks: HomeTask[]; questions: HomeQuestion[];
  /** Settings projects first, in file order, then prefixes found in open or closed runs that no project owns. */
  projects: { name: string; prefixes: string[]; open: number; listed: boolean }[];
  days: HomeDay[]; agents: HomeAgent[];
  coverage: { tasksWithOperator: number; tasksTotal: number };
  /** Tasks the review model flags (requiresAction) that are not in the you group: they show on the Attention page only. */
  attentionElsewhere: number;
  /** Ids of closed tasks, for the search box. */
  closedIds: string[];
  /** Null when the reach check answered; otherwise no task carries `reach`. */
  reachProblem: ReachProblem | null;
}

// The home screen's write routes (POST /api/home/answer, /tasks/:id/hold, /tasks/:id/release, /tasks/:id/apply-decision).
// None of them starts an AI run: they record an answer or a hold, or apply a review decision that is already recorded.
export type HomeAnswer = 'yes' | 'not_yet' | 'continue' | 'later';
export interface HomeAnswerRequest {
  questionId: string; answer: HomeAnswer; until?: string; reason?: string;
  /** What the dialog showed: the tasks its sentence named, and the question's recorded text (null when none). The server answers `gone` and writes nothing when either is no longer so. */
  taskIds: string[]; text: string | null;
}
export interface HomeHoldRequest { reason: string; until?: string }
/** done: written; busy: a step is running on the task or another writer owns it; refused: the office script refused; failed: anything else. */
export type TaskActionOutcome = 'done' | 'busy' | 'refused' | 'failed';
export interface TaskActionResult { taskId: string; outcome: TaskActionOutcome; detail: string | null }
export interface HomeActionResponse { results: TaskActionResult[] }
export type ApplyDecisionOutcome = 'applied' | 'noop' | 'blocked' | 'stale' | 'busy' | 'failed';
export interface ApplyDecisionResponse { outcome: ApplyDecisionOutcome; decision: string | null; phase: string | null; gates: string[]; detail: string | null }
/** A refused request body: nothing was written. */
export type HomeActionErrorCode = 'not_allowed' | 'gone' | 'bad_date' | 'bad_reason' | 'bad_request';
export interface HomeActionError { error: string; code: HomeActionErrorCode }
