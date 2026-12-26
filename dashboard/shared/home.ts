// The home screen's groups of open tasks (GET /api/home). Runtime module, like
// waitKinds: server code imports HOME_GROUPS by relative path.
import type { WaitKind } from './waitKinds';

/** In the order the screen lists them. */
export const HOME_GROUPS = ['you', 'work', 'other', 'close', 'hold', 'quiet'] as const;
export type HomeGroup = (typeof HOME_GROUPS)[number];
export type HomeReasonCode =
  | 'hold' | 'operator' | 'prod_round' | 'check_due' | 'reached' | 'wait' | 'blocked_on' | 'review_wait'
  | 'prod_round_granted' | 'answer_recorded' | 'review_ready' | 'grant' | 'active' | 'quiet';
/** waitKind with operator and wait; ref with blocked_on (the open task) and operator (the task the wait names); gate with grant. */
export interface HomeReason { code: HomeReasonCode; waitKind?: WaitKind; ref?: string; gate?: string }
export type ReachState = 'reached' | 'not_reached' | 'unknown';
export interface TaskReach { state: ReachState; destination: string; repos: string[]; detail: string; fetchedAt: string | null }
export interface HomeTask {
  taskId: string; shortId: string; title: string; project: string;
  group: HomeGroup; rule: 1 | 2 | 3 | 4 | 5 | 6 | 7; reason: HomeReason;
  /** Office calendar days since the latest history row; null when the task records no time at all. */
  idleDays: number | null;
  /** status.yaml cannot be read: still an open task (design 9.9). */
  unreadable: boolean;
  hold?: { reason: string; by: string; at: string };
  checkAfter?: { at: string; what: string; due: boolean };
  reach?: TaskReach;
}
