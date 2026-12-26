import type { HomeQuestion, HomeQuestionKind, HomeTask } from '@shared/home';
import type { HomeFacts } from './homeGroups';

// Home: the tasks of the `you` group, merged into the questions the operator has to answer.
// Pure: no file is read and no clock is called.

const byId = new Intl.Collator(undefined, { numeric: true });
const compareIds = (a: string, b: string) => byId.compare(a, b);

const NO_FACTS: Pick<HomeFacts, 'waits' | 'awaitingGrant' | 'question' | 'isTrain' | 'phase' | 'hasReviewerOutput'> = {
  waits: [], awaitingGrant: [], question: null, isTrain: false, phase: null, hasReviewerOutput: false,
};

type Facts = typeof NO_FACTS;

function longest(tasks: HomeTask[]): number | null {
  const days = tasks.map((t) => t.idleDays).filter((d): d is number => d !== null);
  return days.length === 0 ? null : Math.max(...days);
}

/** Rule 5: among members with a recorded question, trains first, then the longest idle, then the lowest id. */
function questionText(tasks: HomeTask[], factsOf: (id: string) => Facts): Pick<HomeQuestion, 'text' | 'detail' | 'textFrom'> {
  const candidates = tasks.filter((t) => factsOf(t.taskId).question !== null);
  candidates.sort((a, b) => Number(factsOf(b.taskId).isTrain) - Number(factsOf(a.taskId).isTrain)
    || (b.idleDays ?? -Infinity) - (a.idleDays ?? -Infinity)
    || compareIds(a.taskId, b.taskId));
  const pick = candidates[0];
  if (!pick) return { text: null, detail: null, textFrom: null };
  const { text, detail } = factsOf(pick.taskId).question!;
  return { text, detail, textFrom: pick.taskId };
}

function targetsOf(tasks: HomeTask[], factsOf: (id: string) => Facts, keep: (t: HomeTask, g: Facts['awaitingGrant'][number]) => boolean): HomeQuestion['grantTargets'] {
  return tasks.flatMap((t) => factsOf(t.taskId).awaitingGrant.filter((g) => keep(t, g)).map((g) => ({ taskId: t.taskId, ...g })));
}

function base(id: string, project: string, tasks: HomeTask[], factsOf: (id: string) => Facts): Omit<HomeQuestion, 'kind' | 'grantTargets' | 'alsoWaits'> {
  return { id, project, taskIds: tasks.map((t) => t.taskId), waitingDays: longest(tasks), ...questionText(tasks, factsOf) };
}

/** Rule 1: one question per project for the tasks that wait on its prod round. */
function prodRound(project: string, tasks: HomeTask[], factsOf: (id: string) => Facts): HomeQuestion {
  const grantTargets = targetsOf(tasks, factsOf, (t, g) => factsOf(t.taskId).isTrain && g.action === 'deploy_production');
  const alsoWaits = tasks.flatMap((t) => {
    const wait = factsOf(t.taskId).waits.find((w) => w.kind === 'operator_decision' || w.kind === 'operator_approval');
    return wait ? [{ taskId: t.taskId, kind: wait.kind }] : [];
  });
  return {
    ...base(`prod:${project}`, project, tasks, factsOf),
    kind: grantTargets.length > 0 ? 'grant' : 'prod_round_no_train', grantTargets, alsoWaits,
  };
}

/** Rule 4 for the questions of rules 2 and 3. */
function ordinary(id: string, tasks: HomeTask[], factsOf: (id: string) => Facts): HomeQuestion {
  const grantTargets = targetsOf(tasks, factsOf, () => true);
  const kind: HomeQuestionKind = grantTargets.length > 0 ? 'grant'
    : tasks.some((t) => { const f = factsOf(t.taskId); return (f.phase === 'review' || f.phase === 'in_review') && f.hasReviewerOutput; }) ? 'review'
      : tasks.some((t) => t.reason.code === 'check_due') ? 'check_due'
        : 'general';
  return { ...base(id, tasks[0].project, tasks, factsOf), kind, grantTargets: kind === 'grant' ? grantTargets : [], alsoWaits: [] };
}

/** Longest wait first (no time recorded last), then the id. */
function compareQuestions(a: HomeQuestion, b: HomeQuestion): number {
  return (b.waitingDays ?? -Infinity) - (a.waitingDays ?? -Infinity) || compareIds(a.id, b.id);
}

export function buildQuestions(tasks: HomeTask[], facts: ReadonlyMap<string, HomeFacts>): HomeQuestion[] {
  const factsOf = (id: string): Facts => facts.get(id) ?? NO_FACTS;
  const mine = tasks.filter((t) => t.group === 'you').sort((a, b) => compareIds(a.taskId, b.taskId));

  const rounds = new Map<string, HomeTask[]>();
  const refs = new Map<string, HomeTask[]>();
  const questions: HomeQuestion[] = [];
  const push = (map: Map<string, HomeTask[]>, key: string, task: HomeTask) => map.set(key, [...(map.get(key) ?? []), task]);
  for (const task of mine) {
    if (task.reason.code === 'prod_round') push(rounds, task.project, task);
    else if (task.reason.code === 'operator' && task.reason.ref) push(refs, task.reason.ref, task);
    else questions.push(ordinary(task.taskId, [task], factsOf));
  }
  for (const [project, members] of rounds) questions.push(prodRound(project, members, factsOf));
  for (const [ref, members] of refs) questions.push(ordinary(`ref:${ref}`, members, factsOf));
  return questions.sort(compareQuestions);
}
