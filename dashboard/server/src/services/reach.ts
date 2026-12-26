import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ReachState, TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
import type { ReachLookup } from './home';
import { destinationBranch } from './officeSettings';
import { git, GitError, globMatches, listRepos, type RepoInfo } from './worktrees';

// Has a task's code reached its project's destination branch? Answered from the clones
// already on this machine, as of their last fetch. Nothing here writes to a clone or
// fetches: the only git subcommands used are rev-parse, log, rev-list, merge-base,
// cherry and for-each-ref.

export interface ReachEvidence { shas: string[]; prs: { repo: string; number: number }[] }

const COMMIT_ID = /\b[0-9a-f]{7,40}\b/g;
const PULL_URL = /https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)/g;
/** Far deeper than any status.yaml; stops a value that contains itself. */
const MAX_DEPTH = 20;
/** A merge that brought more commits than this is not looked into. */
const MAX_BROUGHT = 50;
const MAX_LISTED = 5;
const CHECKS_AT_ONCE = 4;

/** Commit ids in completion_gates.*.ran.ref and pull-request URLs anywhere in status.yaml. Pure. */
export function reachEvidence(status: Record<string, any>): ReachEvidence {
  const shas = new Set<string>();
  for (const gate of Object.values<any>(status?.completion_gates ?? {})) {
    const ref = gate?.ran?.ref;
    if (typeof ref === 'string') for (const [sha] of ref.matchAll(COMMIT_ID)) shas.add(sha);
  }
  const prs = new Map<string, { repo: string; number: number }>();
  const walk = (value: unknown, depth: number): void => {
    if (typeof value === 'string') {
      for (const [, repo, n] of value.matchAll(PULL_URL)) {
        const pr = { repo, number: Number(n) };
        prs.set(`${repo}#${pr.number}`, pr);
      }
    } else if (value && typeof value === 'object' && depth < MAX_DEPTH) {
      for (const child of Object.values(value)) walk(child, depth + 1);
    }
  };
  walk(status, 0);
  return { shas: [...shas], prs: [...prs.values()] };
}

/** The last fetch of a clone; null when it was never fetched. */
function lastFetch(repoPath: string): string | null {
  try { return fs.statSync(path.join(repoPath, '.git', 'FETCH_HEAD')).mtime.toISOString(); } catch { return null; }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const commitIds = (stdout: string) => stdout.split('\n').filter((line) => /^[0-9a-f]{40,64}$/.test(line));
const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0];

/** What git said about a task; the time of the last fetch is read apart, because it moves without any ref moving. */
interface Finding { state: ReachState; repos: string[]; detail: string }
/** The clones and their refs as one lookup sees them. */
interface Snapshot { clones: RepoInfo[]; refs: (repo: RepoInfo) => Promise<string> }

export class ReachService {
  private readonly cache = new Map<string, { key: string; finding: Finding }>();

  constructor(
    private readonly reposDir: string,
    private readonly run: typeof git = git,
    private readonly fetchedAt: (repoPath: string) => string | null = lastFetch,
  ) {}

  /** Never throws: a git failure is an `unknown` with the reason in detail. */
  check(taskId: string, status: Record<string, any>, project: ProjectSettings | undefined): Promise<TaskReach | null> {
    return this.checkIn(this.snapshot(), taskId, status, project);
  }

  lookup: ReachLookup = async (open) => {
    const snapshot = this.snapshot();
    const found = new Map<string, TaskReach>();
    const queue = [...open];
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const reach = await this.checkIn(snapshot, next.taskId, next.status, next.project);
        if (reach) found.set(next.taskId, reach);
      }
    };
    await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, work));
    return found;
  };

  private snapshot(): Snapshot {
    const refs = new Map<string, Promise<string>>();
    return {
      clones: listRepos(this.reposDir),
      refs: (repo) => {
        const known = refs.get(repo.name) ?? this.fingerprint(repo);
        refs.set(repo.name, known);
        return known;
      },
    };
  }

  private async checkIn({ clones, refs }: Snapshot, taskId: string, status: Record<string, any>, project: ProjectSettings | undefined): Promise<TaskReach | null> {
    const destination = destinationBranch(project);
    if (!project || destination === null) return null;
    const { state, repos, detail } = await this.find(clones, refs, taskId, status, project, destination);
    const times = clones.filter((c) => repos.includes(c.name)).map((c) => this.fetchedAt(c.path)).filter((at): at is string => at !== null);
    return { state, destination, repos, detail, fetchedAt: times.sort()[0] ?? null };
  }

  private async find(clones: RepoInfo[], refs: Snapshot['refs'], taskId: string, status: Record<string, any>, project: ProjectSettings, destination: string): Promise<Finding> {
    const globs = project.repos.flatMap((rule) => rule.match);
    const owns = (name: string) => globs.some((glob) => globMatches(glob, name));
    const held = new Set<string>();
    try {
      const evidence = reachEvidence(status);
      const watched = clones.filter((c) => owns(c.name));
      const fingerprints = await Promise.all(watched.map(refs));
      const key = JSON.stringify([evidence, destination, globs, watched.map((c, i) => [c.name, fingerprints[i]])]);
      const cached = this.cache.get(taskId);
      if (cached?.key === key) return cached.finding;
      const prs = evidence.prs.filter((pr) => owns(pr.repo));
      const finding = await this.examine(taskId, { shas: evidence.shas, prs }, watched, destination, held);
      this.cache.set(taskId, { key, finding });
      return finding;
    } catch (error) {
      // Not cached: the next look may succeed.
      return { state: 'unknown', repos: [...held].sort(), detail: firstLine(error) };
    }
  }

  /** `held` collects the repositories with evidence as they are found, so a failure can still name them. */
  private async examine(taskId: string, { shas, prs }: ReachEvidence, watched: RepoInfo[], destination: string, held: Set<string>): Promise<Finding> {
    const commits = new Map<string, { repo: RepoInfo; sha: string }>();
    const add = (repo: RepoInfo, sha: string) => {
      held.add(repo.name);
      commits.set(`${repo.name} ${sha}`, { repo, sha });
    };

    for (const repo of watched) {
      for (const id of shas) {
        const sha = await this.ask(repo, ['rev-parse', '--verify', '--quiet', `${id}^{commit}`]);
        if (sha !== null) add(repo, sha.trim());
      }
      const named = await this.read(repo, ['log', '--remotes', '--no-merges', '--format=%H', '-E', `--grep=${escapeRe(taskId)}([^0-9]|$)`]);
      for (const sha of commitIds(named)) add(repo, sha);
    }

    const uncloned = new Set<string>();
    const missing: string[] = [];
    for (const { repo: name, number } of prs) {
      held.add(name);
      const repo = watched.find((c) => c.name === name);
      if (!repo) { uncloned.add(name); continue; }
      const [sha] = commitIds(await this.read(repo, ['log', '--remotes', '-1', '--format=%H', '-E', `--grep=^Merge pull request #${number} |\\(#${number}\\)$`]));
      if (sha) add(repo, sha);
      else missing.push(`${name} PR #${number}`);
    }

    const repos = [...held].sort();
    if (uncloned.size > 0) return { state: 'unknown', repos, detail: `not cloned here: ${[...uncloned].sort().join(', ')}` };
    const target = `refs/remotes/origin/${destination}`;
    const without: string[] = [];
    for (const repo of watched.filter((c) => held.has(c.name))) {
      if (await this.ask(repo, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`]) === null) without.push(repo.name);
    }
    if (without.length > 0) return { state: 'unknown', repos, detail: `no branch origin/${destination} in ${without.join(', ')}` };
    const total = commits.size + missing.length;
    if (total === 0) return { state: 'unknown', repos, detail: 'no commit or pull request of this task in the local clones' };

    const lost: string[] = [];
    for (const { repo, sha } of commits.values()) {
      if (!await this.hasReached(repo, sha, target)) lost.push(`${repo.name} ${sha.slice(0, 7)}`);
    }
    lost.push(...missing);
    const summary = `${total - lost.length} of ${total} commits on origin/${destination}`;
    if (lost.length === 0) return { state: 'reached', repos, detail: summary };
    const more = lost.length > MAX_LISTED ? ` and ${lost.length - MAX_LISTED} more` : '';
    return { state: 'not_reached', repos, detail: `${summary}; missing: ${lost.slice(0, MAX_LISTED).join(', ')}${more}` };
  }

  /** On the target itself, or every commit it brought is there, as itself or as a copy. */
  private async hasReached(repo: RepoInfo, sha: string, target: string): Promise<boolean> {
    if (await this.isAncestor(repo, sha, target)) return true;
    const parents = await this.parentCount(repo, sha);
    if (parents < 2) return parents === 1 && this.isCopied(repo, sha, target);
    const brought = commitIds(await this.read(repo, ['rev-list', '--no-merges', `${sha}^1..${sha}`]));
    if (brought.length === 0 || brought.length > MAX_BROUGHT) return false;
    for (const commit of brought) {
      if (await this.isAncestor(repo, commit, target)) continue;
      if (await this.parentCount(repo, commit) === 0 || !await this.isCopied(repo, commit, target)) return false;
    }
    return true;
  }

  private async isAncestor(repo: RepoInfo, sha: string, target: string): Promise<boolean> {
    return await this.ask(repo, ['merge-base', '--is-ancestor', sha, target]) !== null;
  }

  private async parentCount(repo: RepoInfo, sha: string): Promise<number> {
    return (await this.read(repo, ['rev-list', '--parents', '-n', '1', sha])).trim().split(' ').length - 1;
  }

  /** Whether the target has a commit with the same change (a cherry-pick). */
  private async isCopied(repo: RepoInfo, sha: string, target: string): Promise<boolean> {
    return (await this.read(repo, ['cherry', target, sha, `${sha}^`])).split('\n').some((line) => line.startsWith('- '));
  }

  private async fingerprint(repo: RepoInfo): Promise<string> {
    const refs = await this.read(repo, ['for-each-ref', 'refs/remotes', '--format=%(objectname) %(refname)']);
    return createHash('sha256').update(refs).digest('hex');
  }

  /** For rev-parse --verify and merge-base --is-ancestor, whose exit 1 means "no": null then. */
  private async ask(repo: RepoInfo, args: string[]): Promise<string | null> {
    try {
      return await this.run(repo.path, args);
    } catch (error) {
      if (error instanceof GitError && error.code === 1) return null;
      throw new Error(`${repo.name}: ${firstLine(error)}`);
    }
  }

  private async read(repo: RepoInfo, args: string[]): Promise<string> {
    try {
      return await this.run(repo.path, args);
    } catch (error) {
      throw new Error(`${repo.name}: ${firstLine(error)}`);
    }
  }
}
