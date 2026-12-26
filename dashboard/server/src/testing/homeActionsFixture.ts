import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { HomeQuestion, HomeResponse, HomeTask } from '../../../shared/home';
import { REAL_OFFICE } from './officeFixture';

// Test support (excluded from the build) for the home write routes: a throwaway runs/ folder the real
// office scripts write into, and a hand-made home view. Made-up names only (Alpha/AL, Dana).

export const OFFICE_ROOT = REAL_OFFICE;

export interface ScratchRuns {
  runsDir: string;
  /** Writes runs/<id>/status.yaml: a governed task with the given extra fields. */
  task(id: string, extra?: Record<string, unknown>): void;
  read(id: string): Record<string, any>;
  /** Every task's status.yaml bytes, to prove that nothing was written. */
  bytes(): Record<string, string>;
  cleanup(): void;
}

export function scratchRuns(): ScratchRuns {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-actions-'));
  const statusPath = (id: string) => path.join(runsDir, id, 'status.yaml');
  return {
    runsDir,
    task(id, extra = {}) {
      fs.mkdirSync(path.join(runsDir, id), { recursive: true });
      fs.writeFileSync(path.join(runsDir, id, 'task.md'), `# ${id}: Alpha fixture task\n`);
      fs.writeFileSync(statusPath(id), yaml.dump({
        task_id: id, phase: 'assigned', state: 'assigned', iteration: 1, current_agent: 'dev', ready: true,
        blocked_on: [], waiting_for: [], assignment: { primary: 'dev', parallel: false }, updated_at: '2026-12-01', history: [], ...extra,
      }));
    },
    read: (id) => yaml.load(fs.readFileSync(statusPath(id), 'utf8')) as Record<string, any>,
    bytes: () => Object.fromEntries(fs.readdirSync(runsDir).map((id) => [id, fs.readFileSync(statusPath(id), 'utf8')])),
    cleanup: () => fs.rmSync(runsDir, { recursive: true, force: true }),
  };
}

export const operatorWait = (extra: Record<string, unknown> = {}) => ({ kind: 'operator_decision', note: 'Dana decides', ...extra });

export function question(id: string, kind: HomeQuestion['kind'], taskIds: string[], over: Partial<HomeQuestion> = {}): HomeQuestion {
  return {
    id, kind, project: 'Alpha', taskIds, waitingDays: 1, text: null, detail: null, textFrom: null, grantTargets: [], due: null, alsoWaits: [], ...over,
  };
}

export function homeView(questions: HomeQuestion[], tasks: Array<Partial<HomeTask> & { taskId: string }> = []): HomeResponse {
  return { questions, tasks: tasks as HomeTask[] } as HomeResponse;
}

/** The history rows whose phase starts with `answer:`. */
export const answerRows = (status: Record<string, any>): string[] =>
  (status.history as Array<{ phase: string }>).map((row) => row.phase).filter((phase) => phase.startsWith('answer:'));
