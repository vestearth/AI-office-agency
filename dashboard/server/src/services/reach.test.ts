import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ProjectSettings } from '@shared/officeSettings';
import { reachEvidence, ReachService } from './reach';
import { git, GitError } from './worktrees';

// The operator's git configuration (signing, hooks, templates) must not reach these repositories.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const BETA: ProjectSettings = {
  name: 'Beta', prefixes: ['BE'], repos: [{ match: ['svc-*'], startBranch: 'main', why: 'test' }], readOnlyRepos: [], releaseBranches: ['main', 'prod'],
};
const ALPHA: ProjectSettings = { name: 'Alpha', prefixes: ['AL'], repos: [], readOnlyRepos: [], releaseBranches: [] };
const TASK = 'TASK-BE-205';
const READ_ONLY = ['rev-parse', 'log', 'rev-list', 'merge-base', 'cherry', 'for-each-ref'];

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ranRef = (ref: string) => ({ completion_gates: { merge: { status: 'pass', ran: { by: 'ci', ref } } } });
const pull = (repo: string, n: number) => `https://github.com/acme/${repo}/pull/${n}`;

/** A clone whose pushes keep its origin/* refs current, as a fetch would. */
class Clone {
  private files = 0;
  constructor(readonly dir: string) {}
  git(...args: string[]) { return sh(this.dir, ...args); }
  /** Commits a new file on the current branch; returns the commit id. */
  commit(message: string): string {
    const file = `${path.basename(this.dir)}-${this.git('branch', '--show-current').replace(/\W/g, '-')}-${++this.files}.txt`;
    fs.writeFileSync(path.join(this.dir, file), `${message}\n`);
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
    return this.git('rev-parse', 'HEAD');
  }
  push(...refs: string[]) { this.git('push', '-q', 'origin', ...refs); }
  /** Runs `change` with prod checked out, pushes prod, and returns to main. */
  onProd<T>(change: () => T): T {
    this.git('checkout', '-q', 'prod');
    const result = change();
    this.push('prod');
    this.git('checkout', '-q', 'main');
    return result;
  }
  /** A pull request merged into main with a merge commit; returns the merge and the commit it brought. */
  mergePull(n: number, message = 'feat: change'): { merge: string; brought: string } {
    this.git('checkout', '-q', '-b', `topic-${n}`);
    const brought = this.commit(message);
    this.git('checkout', '-q', 'main');
    this.git('merge', '-q', '--no-ff', '-m', `Merge pull request #${n} from acme/topic-${n}`, `topic-${n}`);
    this.push('main');
    return { merge: this.git('rev-parse', 'HEAD'), brought };
  }
}

/** A temporary folder of clones, each with its own bare origin. */
function lab(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-reach-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const reposDir = path.join(root, 'repos');
  fs.mkdirSync(reposDir);
  const cloneOf = (origin: string, name: string): Clone => {
    sh(root, 'clone', '-q', origin, path.join(reposDir, name));
    const clone = new Clone(path.join(reposDir, name));
    clone.git('config', 'user.name', 'Test');
    clone.git('config', 'user.email', 'test@example.test');
    return clone;
  };
  return {
    reposDir,
    cloneOf,
    originOf: (name: string) => path.join(root, `${name}.git`),
    /** main and, unless told otherwise, a prod that already has a commit main lacks. */
    repo(name: string, { prod = true } = {}): Clone {
      sh(root, 'init', '-q', '--bare', '-b', 'main', `${name}.git`);
      const clone = cloneOf(path.join(root, `${name}.git`), name);
      clone.git('checkout', '-q', '-B', 'main');
      clone.commit('chore: initial');
      clone.push('main');
      if (prod) {
        clone.git('branch', 'prod');
        clone.onProd(() => clone.commit('chore: release notes'));
      }
      return clone;
    },
  };
}

/** The real git, with every call recorded. */
function recorder() {
  const calls: { cwd: string; args: string[] }[] = [];
  const run: typeof git = (cwd, args, timeoutMs) => {
    calls.push({ cwd, args });
    return git(cwd, args, timeoutMs);
  };
  return { calls, run, commands: () => calls.map((c) => c.args[0]) };
}

test('reachEvidence reads commit ids from ran.ref and pull requests from any text', () => {
  const e = reachEvidence({ completion_gates: { a: { status: 'pass', ran: { by: 'ci', ref: 'svc-api 1a2b3c4 (PR #7) + request e84bafa098a1a4f6bf5a8c4969429b8d' } } },
    history: [{ reason: 'merged https://github.com/acme/svc-api/pull/12 and https://github.com/acme/svc-web/pull/3' }] });
  assert.deepEqual(e.shas, ['1a2b3c4', 'e84bafa098a1a4f6bf5a8c4969429b8d']);
  assert.deepEqual(e.prs, [{ repo: 'svc-api', number: 12 }, { repo: 'svc-web', number: 3 }]);
});

test('reachEvidence keeps each find once, in order, and ignores what is not lower-case hex or text', () => {
  const e = reachEvidence({
    completion_gates: {
      a: { status: 'pending', ran: { ref: 'bbbbbbb aaaaaaa ABCDEF1 abc123' } },
      b: { status: 'fail', ran: { ref: 'aaaaaaa ccccccc' } },
      c: { ran: { ref: 1234567 } }, d: { ran: 'ddddddd' }, e: null,
    },
    notes: ['eeeeeee', pull('svc-web', 3), { deep: `${pull('svc-api', 12)}/files and ${pull('svc-web', 3)}` }],
    updated_at: new Date(0),
  });
  assert.deepEqual(e, { shas: ['bbbbbbb', 'aaaaaaa', 'ccccccc'], prs: [{ repo: 'svc-web', number: 3 }, { repo: 'svc-api', number: 12 }] });
});

test('reachEvidence finds nothing in a status of another shape, and stops in one that contains itself', () => {
  const loop: Record<string, any> = { url: pull('svc-api', 12) };
  loop.self = loop;
  assert.deepEqual(reachEvidence(loop), { shas: [], prs: [{ repo: 'svc-api', number: 12 }] });
  for (const status of [null, undefined, 7, [], { completion_gates: 'none' }, { completion_gates: [null, 3] }]) {
    assert.deepEqual(reachEvidence(status as any), { shas: [], prs: [] });
  }
});

test('a commit that is an ancestor of the destination has reached it', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const sha = api.commit('fix: one');
  api.push('main');
  api.onProd(() => api.git('merge', '-q', '--no-ff', '-m', 'release', 'main'));

  assert.deepEqual(await new ReachService(reposDir).check(TASK, ranRef(`svc-api ${sha.slice(0, 9)}`), BETA), {
    state: 'reached', destination: 'prod', repos: ['svc-api'], detail: '1 of 1 commits on origin/prod', fetchedAt: null,
  });
});

test('a commit on main only has not reached prod', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const old = api.git('rev-parse', 'origin/prod');
  const sha = api.commit('fix: one');
  api.push('main');

  const reach = await new ReachService(reposDir).check(TASK, ranRef(`${old} ${sha}`), BETA);
  assert.equal(reach?.state, 'not_reached');
  assert.equal(reach?.detail, `1 of 2 commits on origin/prod; missing: svc-api ${sha.slice(0, 7)}`);
});

test('a commit copied to the destination by cherry-pick has reached it', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const sha = api.commit('fix: one');
  api.push('main');
  const copy = api.onProd(() => { api.git('cherry-pick', sha); return api.git('rev-parse', 'HEAD'); });
  assert.notEqual(copy, sha);

  assert.equal((await new ReachService(reposDir).check(TASK, ranRef(sha), BETA))?.state, 'reached');
});

test('a merged pull request counts through the commits it brought, copied or not', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const { merge, brought } = api.mergePull(12);
  const status = { history: [{ reason: `merged ${pull('svc-api', 12)}` }] };

  const before = await new ReachService(reposDir).check(TASK, status, BETA);
  assert.equal(before?.state, 'not_reached');
  assert.equal(before?.detail, `0 of 1 commits on origin/prod; missing: svc-api ${merge.slice(0, 7)}`);

  api.onProd(() => api.git('cherry-pick', brought));
  assert.equal((await new ReachService(reposDir).check(TASK, status, BETA))?.state, 'reached');
  // The same commit from ran.ref and from the URL is one piece of evidence.
  const twice = await new ReachService(reposDir).check(TASK, { ...status, ...ranRef(merge) }, BETA);
  assert.equal(twice?.detail, '1 of 1 commits on origin/prod');
});

test('a squash-merged pull request is found by the number that ends its subject', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  api.commit('feat: other (#120)');
  api.push('main');
  const status = { note: pull('svc-api', 12) };
  assert.equal((await new ReachService(reposDir).check(TASK, status, BETA))?.detail, '0 of 1 commits on origin/prod; missing: svc-api PR #12');

  const sha = api.commit('feat: change (#12)');
  api.push('main');
  assert.equal((await new ReachService(reposDir).check(TASK, status, BETA))?.detail, `0 of 1 commits on origin/prod; missing: svc-api ${sha.slice(0, 7)}`);
});

test('a merge that brought no commit, or more than fifty, has not reached the destination', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  api.commit('fix: one');
  const empty = api.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-p', 'HEAD~1', '-m', 'empty merge');
  assert.equal((await new ReachService(reposDir).check(TASK, ranRef(empty), BETA))?.state, 'not_reached');

  const { merge } = api.mergePull(12);
  const onProd = api.git('rev-parse', 'origin/prod');
  const bringing = (count: number): typeof git => async (cwd, args) =>
    args[0] === 'rev-list' && args.includes('--no-merges') ? `${onProd}\n`.repeat(count) : git(cwd, args);
  assert.equal((await new ReachService(reposDir, bringing(50)).check(TASK, ranRef(merge), BETA))?.state, 'reached');
  assert.equal((await new ReachService(reposDir, bringing(51)).check(TASK, ranRef(merge), BETA))?.state, 'not_reached');
});

test('a commit without a parent is judged by ancestry alone', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const root = api.git('commit-tree', 'HEAD^{tree}', '-m', 'another root');
  const { run, commands } = recorder();
  assert.equal((await new ReachService(reposDir, run).check(TASK, ranRef(root), BETA))?.state, 'not_reached');
  assert.ok(!commands().includes('cherry'));
});

test('a pull request with no merge commit in the clone has not reached anything', async (t) => {
  const { repo, reposDir } = lab(t);
  repo('svc-api');
  const reach = await new ReachService(reposDir).check(TASK, { note: pull('svc-api', 99) }, BETA);
  assert.equal(reach?.state, 'not_reached');
  assert.deepEqual(reach?.repos, ['svc-api']);
  assert.equal(reach?.detail, '0 of 1 commits on origin/prod; missing: svc-api PR #99');
});

test('commits that name the task are evidence when status.yaml records none', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  api.onProd(() => api.commit('fix: x (TASK-BE-205)'));
  // Another task whose id only starts the same, on main alone.
  api.commit('fix: y (TASK-BE-2050)');
  api.push('main');

  const service = new ReachService(reposDir);
  const reach = await service.check(TASK, {}, BETA);
  assert.equal(reach?.state, 'reached');
  assert.equal(reach?.detail, '1 of 1 commits on origin/prod');
  assert.equal((await service.check('TASK-BE-2050', {}, BETA))?.state, 'not_reached');
  // The id is text, not a pattern.
  assert.equal((await service.check('TASK.BE.205', {}, BETA))?.state, 'unknown');
});

test('one commit that names the task and is missing from the destination is enough for not_reached', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const done = api.onProd(() => api.commit('fix: x (TASK-BE-205)'));
  const left = api.commit('fix: follow-up\n\nTASK-BE-205');
  api.push('main');

  const reach = await new ReachService(reposDir).check(TASK, ranRef(done), BETA);
  assert.equal(reach?.state, 'not_reached');
  assert.equal(reach?.detail, `1 of 2 commits on origin/prod; missing: svc-api ${left.slice(0, 7)}`);
});

test('the detail names five missing pieces at most', async (t) => {
  const { repo, reposDir } = lab(t);
  repo('svc-api');
  const notes = [1, 2, 3, 4, 5, 6, 7].map((n) => pull('svc-api', n));
  assert.equal((await new ReachService(reposDir).check(TASK, { notes }, BETA))?.detail,
    '0 of 7 commits on origin/prod; missing: svc-api PR #1, svc-api PR #2, svc-api PR #3, svc-api PR #4, svc-api PR #5 and 2 more');
});

test('no evidence, a repository that is not cloned, or no destination branch is unknown, never reached', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const sha = api.git('rev-parse', 'origin/prod');
  const service = new ReachService(reposDir);

  const none = await service.check(TASK, {}, BETA);
  assert.equal(none?.state, 'unknown');
  assert.deepEqual(none?.repos, []);
  // Hex that is no commit of any clone is not evidence.
  assert.equal((await service.check(TASK, ranRef('e84bafa098a1a4f6bf5a8c4969429b8d'), BETA))?.state, 'unknown');

  const uncloned = await service.check(TASK, { ...ranRef(sha), note: pull('svc-web', 3) }, BETA);
  assert.equal(uncloned?.state, 'unknown');
  assert.deepEqual(uncloned?.repos, ['svc-api', 'svc-web']);
  assert.match(uncloned!.detail, /svc-web/);

  const jobs = repo('svc-jobs', { prod: false });
  const noBranch = await service.check(TASK, ranRef(`${sha} ${jobs.git('rev-parse', 'HEAD')}`), BETA);
  assert.equal(noBranch?.state, 'unknown');
  assert.deepEqual(noBranch?.repos, ['svc-api', 'svc-jobs']);
  assert.match(noBranch!.detail, /origin\/prod.*svc-jobs/);
});

test('a commit id found in two repositories must be on the destination in both', async (t) => {
  const { repo, reposDir, cloneOf, originOf } = lab(t);
  const api = repo('svc-api');
  const sha = api.commit('fix: one');
  api.push('main');
  // A clone of the same origin that has not seen the release below.
  cloneOf(originOf('svc-api'), 'svc-web');
  api.onProd(() => api.git('merge', '-q', '--no-ff', '-m', 'release', 'main'));

  const reach = await new ReachService(reposDir).check(TASK, ranRef(sha), BETA);
  assert.equal(reach?.state, 'not_reached');
  assert.deepEqual(reach?.repos, ['svc-api', 'svc-web']);
  assert.equal(reach?.detail, `1 of 2 commits on origin/prod; missing: svc-web ${sha.slice(0, 7)}`);
});

test('a pull request in a repository outside the project is not evidence', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  repo('office-tools');
  const { calls, run } = recorder();
  const service = new ReachService(reposDir, run);
  const note = pull('office-tools', 5);

  assert.equal((await service.check(TASK, { note }, BETA))?.state, 'unknown');
  const reach = await service.check(TASK, { note, ...ranRef(api.git('rev-parse', 'origin/prod')) }, BETA);
  assert.equal(reach?.state, 'reached');
  assert.deepEqual(reach?.repos, ['svc-api']);
  assert.deepEqual([...new Set(calls.map((c) => path.basename(c.cwd)))], ['svc-api']);
});

test('a project with no release branches has no reach at all', async (t) => {
  const { reposDir } = lab(t);
  const service = new ReachService(reposDir);
  assert.equal(await service.check('TASK-AL-1', {}, ALPHA), null);
  assert.equal(await service.check('TASK-1', {}, undefined), null);
});

test('a git failure is unknown with the reason, never a throw', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const sha = api.commit('fix: one');
  api.push('main');
  const failing = (command: string, code: number | null): typeof git => async (cwd, args) => {
    if (args[0] === command) throw new GitError(`git ${command}: broken pipe\nsecond line`, code);
    return git(cwd, args);
  };
  // Exit 1 is an answer from rev-parse and merge-base only.
  const cases: [string, number | null][] = [
    ['for-each-ref', 1], ['log', 1], ['rev-list', 1], ['cherry', 1], ['rev-parse', 128], ['rev-parse', null], ['merge-base', 128], ['merge-base', null],
  ];
  for (const [command, code] of cases) {
    const reach = await new ReachService(reposDir, failing(command, code)).check(TASK, ranRef(sha), BETA);
    assert.equal(reach?.state, 'unknown', `${command} ${code}`);
    assert.match(reach!.detail, new RegExp(`git ${command}: broken pipe$`));
  }
  for (const status of [null, 'text', [], { completion_gates: 3 }]) {
    assert.equal((await new ReachService(reposDir).check(TASK, status as any, BETA))?.state, 'unknown');
  }
});

test('fetchedAt is the oldest fetch among the repositories with evidence', async (t) => {
  const { repo, reposDir } = lab(t);
  const [api, web, jobs] = ['svc-api', 'svc-web', 'svc-jobs'].map((name) => repo(name));
  const fetched = (clone: Clone, at: string) => {
    const file = path.join(clone.dir, '.git', 'FETCH_HEAD');
    fs.writeFileSync(file, '');
    fs.utimesSync(file, new Date(at), new Date(at));
  };
  const status = ranRef([api, web].map((c) => c.git('rev-parse', 'origin/prod')).join(' '));
  const service = new ReachService(reposDir);
  const at = async () => (await service.check(TASK, status, BETA))?.fetchedAt;

  fetched(jobs, '2026-01-01T00:00:00.000Z');
  assert.equal(await at(), null);
  fetched(api, '2026-03-02T00:00:00.000Z');
  assert.equal(await at(), '2026-03-02T00:00:00.000Z');
  fetched(web, '2026-03-01T00:00:00.000Z');
  assert.equal(await at(), '2026-03-01T00:00:00.000Z');
  // A fetch that brought nothing new still moves the time of a reused result.
  fetched(web, '2026-03-05T00:00:00.000Z');
  assert.equal(await at(), '2026-03-02T00:00:00.000Z');
});

test('the result is reused until the evidence or the remote refs change', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const sha = api.commit('fix: one');
  api.push('main');
  const { calls, run, commands } = recorder();
  const service = new ReachService(reposDir, run);
  const look = async (status: Record<string, any>, project = BETA) => {
    calls.length = 0;
    return (await service.lookup([{ taskId: TASK, status, project }])).get(TASK);
  };

  assert.equal((await look(ranRef(sha)))?.state, 'not_reached');
  assert.ok(commands().length > 1);
  assert.equal((await look(ranRef(sha)))?.state, 'not_reached');
  assert.deepEqual(commands(), ['for-each-ref']);

  await look({ ...ranRef(sha), note: pull('svc-api', 99) });
  assert.ok(commands().length > 1, 'new evidence is checked');
  assert.equal((await look(ranRef(sha), { ...BETA, releaseBranches: ['main'] }))?.state, 'reached');

  await look(ranRef(sha));
  api.onProd(() => api.git('cherry-pick', sha));
  assert.equal((await look(ranRef(sha)))?.state, 'reached');
  assert.ok(commands().length > 1, 'moved refs are checked');
});

test('a result that came from a git failure is not reused', async (t) => {
  const { repo, reposDir } = lab(t);
  const sha = repo('svc-api').git('rev-parse', 'origin/prod');
  let broken = true;
  const service = new ReachService(reposDir, async (cwd, args) => {
    if (broken && args[0] === 'merge-base') throw new GitError('git merge-base: timed out after 30 s', null);
    return git(cwd, args);
  });
  assert.equal((await service.check(TASK, ranRef(sha), BETA))?.state, 'unknown');
  broken = false;
  assert.equal((await service.check(TASK, ranRef(sha), BETA))?.state, 'reached');
});

test('lookup reads the refs of a repository once, leaves out tasks without a destination, and checks four at a time', async (t) => {
  const { repo, reposDir } = lab(t);
  repo('svc-api');
  repo('office-tools');
  const { calls, run, commands } = recorder();
  let running = 0;
  let most = 0;
  const service = new ReachService(reposDir, async (cwd, args) => {
    // Each check runs its git commands one after another, so commands at once are checks at once.
    most = Math.max(most, ++running);
    try { return await run(cwd, args); } finally { running--; }
  });
  const beta = Array.from({ length: 9 }, (_, i) => ({ taskId: `TASK-BE-${i + 1}`, status: {}, project: BETA }));

  const found = await service.lookup([{ taskId: 'TASK-AL-1', status: {}, project: ALPHA }, ...beta, { taskId: 'TASK-7', status: {}, project: undefined }]);
  assert.deepEqual([...found.keys()].sort(), beta.map((b) => b.taskId));
  assert.equal(commands().filter((c) => c === 'for-each-ref').length, 1);
  assert.deepEqual([...new Set(calls.map((c) => path.basename(c.cwd)))], ['svc-api']);
  assert.equal(most, 4);

  calls.length = 0;
  assert.equal((await service.lookup([{ taskId: 'TASK-AL-1', status: {}, project: ALPHA }])).size, 0);
  assert.equal(calls.length, 0);
});

test('lookup answers even when git fails for every task', async (t) => {
  const { repo, reposDir } = lab(t);
  repo('svc-api');
  const service = new ReachService(reposDir, async () => { throw new GitError('git: spawn failed', null); });
  const found = await service.lookup([1, 2].map((n) => ({ taskId: `TASK-BE-${n}`, status: {}, project: BETA })));
  assert.deepEqual([...found.values()].map((r) => r.state), ['unknown', 'unknown']);
});

test('the check never writes: every git subcommand it runs is on the read-only list', async (t) => {
  const { repo, reposDir } = lab(t);
  const api = repo('svc-api');
  const { merge } = api.mergePull(12, 'feat: x (TASK-BE-205)');
  const { run, commands } = recorder();
  await new ReachService(reposDir, run).check(TASK, { ...ranRef(merge), note: pull('svc-api', 12) }, BETA);
  assert.deepEqual([...new Set(commands())].sort(), [...READ_ONLY].sort());
});
