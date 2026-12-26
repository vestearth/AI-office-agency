import type { HomeResponse, HomeTask, ReachProblem, TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
// Runtime value: relative import (the @shared alias is type-only under ts-node).
import { HOME_GROUPS } from '../../../shared/home';
import type { ReadGateView } from './gateView';
import { buildAgents, buildDays } from './homeActivity';
import { classifyOpenTasks, factsFromScan, isOpen, projectOwning } from './homeGroups';
import { buildQuestions } from './homeQuestions';
import { officeTimeZone } from './officeTime';
import { taskPrefix } from './releaseLadder';
import type { ReviewModelService, ReviewScanRow } from './reviewModel';

/** Which open tasks have their code on the destination branch; a task it does not name is unchecked. */
export type ReachLookup = (open: { taskId: string; status: Record<string, any>; project: ProjectSettings | undefined }[]) => Promise<Map<string, TaskReach>>;
export const NO_REACH: ReachLookup = async () => new Map();
/** The home view answers without reach when the lookup takes longer; the lookup itself keeps going. */
export const REACH_TIME_LIMIT_MS = 8000;

const byId = new Intl.Collator(undefined, { numeric: true });

function countGroups(tasks: HomeTask[]): HomeResponse['counts'] {
  return Object.fromEntries(HOME_GROUPS.map((group) => {
    const members = tasks.filter((task) => task.group === group);
    const days = members.map((task) => task.idleDays).filter((d): d is number => d !== null);
    return [group, { tasks: members.length, oldestDays: days.length > 0 ? Math.max(...days) : null }];
  })) as HomeResponse['counts'];
}

function listProjects(rows: ReviewScanRow[], tasks: HomeTask[], projects: ProjectSettings[]): HomeResponse['projects'] {
  const open = (name: string) => tasks.filter((task) => task.project === name).length;
  const unowned = [...new Set(rows.map((row) => taskPrefix(row.summary.taskId)))]
    .filter((prefix) => !projectOwning(projects, prefix))
    .sort(byId.compare);
  return [
    ...projects.map(({ name, prefixes }) => ({ name, prefixes, open: open(name) })),
    // 'TASK' stands for the ids without a prefix.
    ...unowned.map((prefix) => ({ name: prefix, prefixes: prefix === 'TASK' ? [] : [prefix], open: open(prefix) })),
  ];
}

/** The whole home view. Pure: no file is read, no clock is called, and the shared scan rows are never changed. */
export function buildHome(rows: ReviewScanRow[], projects: ProjectSettings[], reach: ReadonlyMap<string, TaskReach>, now: Date, timezone: string, reachProblem: ReachProblem | null = null): HomeResponse {
  const facts = rows.filter(isOpen).map((row) => factsFromScan(row, projects));
  const tasks = classifyOpenTasks(facts, reach, now);
  const mine = new Set(tasks.filter((task) => task.group === 'you').map((task) => task.taskId));
  return {
    generatedAt: now.toISOString(),
    timezone,
    openTotal: tasks.length,
    counts: countGroups(tasks),
    tasks,
    questions: buildQuestions(tasks, new Map(facts.map((f) => [f.taskId, f]))),
    projects: listProjects(rows, tasks, projects),
    ...buildAgents(rows, now),
    days: buildDays(rows, now),
    attentionElsewhere: rows.filter(({ summary }) => summary.requiresAction && !mine.has(summary.taskId)).length,
    closedIds: rows.filter((row) => !isOpen(row)).map((row) => row.summary.taskId).sort(byId.compare),
    reachProblem,
  };
}

/** Keeps no cache: the review model's scan already has one, dropped whenever a run changes. */
export class HomeService {
  constructor(
    private readonly reviewModel: ReviewModelService,
    private readonly projects: ProjectSettings[],
    private readonly reach: ReachLookup = NO_REACH,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async get(readGate?: ReadGateView): Promise<HomeResponse> {
    const rows = await this.reviewModel.getScan(readGate);
    const { reach, problem } = await this.lookUpReach(rows.filter(isOpen));
    return buildHome(rows, this.projects, reach, this.clock(), officeTimeZone(), problem);
  }

  /** The view must still answer when the lookup fails or is slow: its tasks then count as unchecked, and it says so. */
  private async lookUpReach(open: ReviewScanRow[]): Promise<{ reach: Map<string, TaskReach>; problem: ReachProblem | null }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const lookup = this.reach(open.map(({ summary: { taskId }, status }) => ({
        taskId, status, project: projectOwning(this.projects, taskPrefix(taskId)),
      })));
      // Not cancelled: a lookup past the limit finishes and fills the reach cache for the next request.
      lookup.catch(() => {});
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), REACH_TIME_LIMIT_MS); });
      const reach = await Promise.race([lookup, late]);
      return reach ? { reach, problem: null } : { reach: new Map(), problem: 'timeout' };
    } catch (error) {
      console.error('Failed to look up which tasks reached their destination:', error);
      return { reach: new Map(), problem: 'failed' };
    } finally {
      clearTimeout(timer);
    }
  }
}
