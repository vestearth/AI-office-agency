import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ReachSources, ReachState, TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
import type { ReachLookup } from './home';
import { destinationBranch, destinationFor } from './officeSettings';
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
/** A longer list ends in "and N more". */
const MAX_LISTED = 5;
/** An id of this length in ran.ref is taken for a commit; a shorter one may be a request id, a date or an image tag. */
const FULL_ID = 40;
const CHECKS_AT_ONCE = 4;

/** Commit ids in completion_gates.*.ran.ref and pull-request URLs in any text under completion_gates.<gate>. Pure. */
export function reachEvidence(status: Record<string, any>): ReachEvidence {
  const shas = new Set<string>();
  const gates = Object.values<any>(status?.completion_gates ?? {});
  for (const gate of gates) {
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
  for (const gate of gates) walk(gate, 0);
  return { shas: [...shas], prs: [...prs.values()] };
}

/** The last fetch of a clone; null when it was never fetched. */
function lastFetch(repoPath: string): string | null {
  try { return fs.statSync(path.join(repoPath, '.git', 'FETCH_HEAD')).mtime.toISOString(); } catch { return null; }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const commitIds = (stdout: string) => stdout.split('\n').filter((line) => /^[0-9a-f]{40,64}$/.test(line));
const short = (sha: string) => sha.slice(0, 7);
const listed = (items: string[]) => items.slice(0, MAX_LISTED).join(', ') + (items.length > MAX_LISTED ? ` and ${items.length - MAX_LISTED} more` : '');
/** In a partial clone git would download a missing object and write it there; this makes it fail instead. */
const gitWithoutDownloads: typeof git = (cwd, args, timeoutMs) => git(cwd, args, timeoutMs, { GIT_NO_LAZY_FETCH: '1' });
const owned = (project: ProjectSettings, name: string) => project.repos.some((rule) => rule.match.some((glob) => globMatches(glob, name)));
/** Some repository of the project, or the project itself, says where changes end up. */
const hasDestination = (project: ProjectSettings) => destinationBranch(project) !== null || project.repos.some((rule) => (rule.releaseBranches ?? []).length > 0);
const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0];

/** What git said about a task; the time of the last fetch is read apart, because it moves without any ref moving. */
interface Finding { state: ReachState; repos: string[]; detail: string; sources: ReachSources }
/** Filled while a task is examined, so that an answer cut short by a git failure still carries it. */
interface Seen { repos: Set<string>; shortIdsNotFound: number; sources: ReachSources }
/** The clones and their refs as one lookup sees them. */
interface Snapshot { clones: RepoInfo[]; refs: (repo: RepoInfo) => Promise<string> }

export class ReachService {
  private readonly cache = new Map<string, { key: string; finding: Finding }>();
  /** Lookups still running, by the tasks they were asked about: the same question while one runs shares its answer. */
  private readonly running = new Map<string, Promise<Map<string, TaskReach>>>();

  constructor(
    private readonly reposDir: string,
    private readonly run: typeof git = gitWithoutDownloads,
    private readonly fetchedAt: (repoPath: string) => string | null = lastFetch,
  ) {}

  /** Never throws: a git failure is an `unknown` with the reason in detail. */
  check(taskId: string, status: Record<string, any>, project: ProjectSettings | undefined): Promise<TaskReach | null> {
    return this.checkIn(this.snapshot(), taskId, status, project);
  }

  lookup: ReachLookup = (open) => {
    // Only what the check reads: a whole status.yaml can contain a cycle, which JSON cannot write.
    const key = JSON.stringify(open.map(({ taskId, status, project }) => [taskId, reachEvidence(status), project]));
    const known = this.running.get(key);
    if (known) return known;
    const started = this.lookupAll(open).finally(() => this.running.delete(key));
    this.running.set(key, started);
    return started;
  };

  private lookupAll: ReachLookup = async (open) => {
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
    if (!project || !hasDestination(project)) return null;
    const { state, repos, detail, sources } = await this.find(clones, refs, taskId, status, project);
    const times = clones.filter((c) => repos.includes(c.name)).map((c) => this.fetchedAt(c.path)).filter((at): at is string => at !== null);
    // The repositories with evidence, else every clone the project covers, else the project's own.
    const named = repos.length > 0 ? repos : clones.filter((c) => owned(project, c.name)).map((c) => c.name);
    const branches = [...new Set(named.map((name) => destinationFor(project, name)).filter((b): b is string => b !== null))].sort();
    const destination = branches.length > 0 ? branches.join(', ') : (destinationBranch(project) ?? '');
    return { state, destination, repos, detail, fetchedAt: times.sort()[0] ?? null, sources };
  }

  private async find(clones: RepoInfo[], refs: Snapshot['refs'], taskId: string, status: Record<string, any>, project: ProjectSettings): Promise<Finding> {
    const globs = project.repos.flatMap((rule) => rule.match);
    const owns = (name: string) => owned(project, name);
    const seen: Seen = { repos: new Set(), shortIdsNotFound: 0, sources: { recorded: 0, pulls: 0, named: 0 } };
    const finding = (state: ReachState, detail: string): Finding => ({
      state, repos: [...seen.repos].sort(), sources: { ...seen.sources },
      detail: seen.shortIdsNotFound > 0 ? `${detail}; ${seen.shortIdsNotFound} id(s) from ran.ref not found in the clones` : detail,
    });
    try {
      const evidence = reachEvidence(status);
      const watched = clones.filter((c) => owns(c.name));
      const fingerprints = await Promise.all(watched.map(refs));
      const key = JSON.stringify([evidence, globs, watched.map((c, i) => [c.name, destinationFor(project, c.name), fingerprints[i]])]);
      const cached = this.cache.get(taskId);
      if (cached?.key === key) return cached.finding;
      const prs = evidence.prs.filter((pr) => owns(pr.repo));
      const [state, detail] = await this.examine(taskId, { shas: evidence.shas, prs }, watched, project, seen);
      const found = finding(state, detail);
      this.cache.set(taskId, { key, finding: found });
      return found;
    } catch (error) {
      // Not cached: the next look may succeed.
      return finding('unknown', firstLine(error));
    }
  }

  private async examine(taskId: string, { shas, prs }: ReachEvidence, watched: RepoInfo[], project: ProjectSettings, seen: Seen): Promise<[ReachState, string]> {
    const commits = new Map<string, { repo: RepoInfo; sha: string }>();
    const recorded = new Set<string>();
    const named = new Set<string>();
    /** The commits each pull request brought, by repository and number. */
    const pulled = new Map<string, Set<string>>();
    // recorded: found from ran.ref. pulls: pull requests with a commit not recorded. named: not recorded and not from a pull request.
    const recount = () => {
      const fromPulls = new Set([...pulled.values()].flatMap((keys) => [...keys]));
      seen.sources.recorded = recorded.size;
      seen.sources.pulls = [...pulled.values()].filter((keys) => [...keys].some((key) => !recorded.has(key))).length;
      seen.sources.named = [...named].filter((key) => !recorded.has(key) && !fromPulls.has(key)).length;
    };
    const add = (repo: RepoInfo, sha: string) => {
      seen.repos.add(repo.name);
      const key = `${repo.name} ${sha}`;
      commits.set(key, { repo, sha });
      return key;
    };

    const notFound = new Set(shas);
    for (const repo of watched) {
      for (const id of shas) {
        const sha = await this.ask(repo, ['rev-parse', '--verify', '--quiet', `${id}^{commit}`]);
        if (sha === null) continue;
        notFound.delete(id);
        recorded.add(add(repo, sha.trim()));
        recount();
      }
      const found = await this.read(repo, ['log', '--remotes', '--no-merges', '--format=%H', '-E', `--grep=${escapeRe(taskId)}([^0-9]|$)`]);
      for (const sha of commitIds(found)) named.add(add(repo, sha));
      recount();
    }

    const absent = [...notFound].filter((id) => id.length === FULL_ID);
    seen.shortIdsNotFound = notFound.size - absent.length;

    const uncloned = new Set<string>();
    const missing: { label: string; repo: string }[] = [];
    for (const { repo: name, number } of prs) {
      seen.repos.add(name);
      const repo = watched.find((c) => c.name === name);
      if (!repo) { uncloned.add(name); continue; }
      const merged = await this.pullCommits(repo, number);
      if (merged.length === 0) missing.push({ label: `${name} PR #${number}`, repo: name });
      if (merged.length > 0) pulled.set(`${name}#${number}`, new Set(merged.map((sha) => add(repo, sha))));
      recount();
    }

    if (uncloned.size > 0) return ['unknown', `not cloned here: ${[...uncloned].sort().join(', ')}`];
    if (absent.length > 0) return ['unknown', `commit ${listed(absent.map(short))} recorded in ran.ref is in no local clone of the project`];
    // Each repository is checked against its own destination.
    const targetOf = new Map<string, { branch: string | null; ref: string }>();
    const holders = watched.filter((c) => seen.repos.has(c.name));
    const noBranch = new Map<string, string[]>();
    const noDestination: string[] = [];
    for (const repo of holders) {
      const branch = destinationFor(project, repo.name);
      targetOf.set(repo.name, { branch, ref: `refs/remotes/origin/${branch}` });
      if (branch === null) { noDestination.push(repo.name); continue; }
      if (await this.ask(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]) === null) {
        noBranch.set(branch, [...(noBranch.get(branch) ?? []), repo.name]);
      }
    }
    if (noDestination.length > 0) return ['unknown', `no destination branch is set for ${noDestination.join(', ')}`];
    if (noBranch.size > 0) return ['unknown', [...noBranch].map(([branch, names]) => `no branch origin/${branch} in ${names.join(', ')}`).join('; ')];
    const total = commits.size + missing.length;
    if (total === 0) return ['unknown', 'no commit or pull request of this task in the local clones'];

    const branches = [...new Set([...targetOf.values()].map((t) => t.branch))].sort();
    // With more than one destination, each missing item says which branch it is missing from.
    const onBranch = (repo: string) => branches.length > 1 ? ` (origin/${targetOf.get(repo)?.branch})` : '';
    const lost: string[] = [];
    for (const { repo, sha } of commits.values()) {
      if (!await this.hasReached(repo, sha, targetOf.get(repo.name)!.ref)) lost.push(`${repo.name} ${short(sha)}${onBranch(repo.name)}`);
    }
    lost.push(...missing.map(({ label, repo }) => `${label}${onBranch(repo)}`));
    const onBranches = branches.map((b) => `origin/${b}`).join(', ');
    const summary = `${total - lost.length} of ${total} commits on ${onBranches}`;
    if (lost.length > 0) return ['not_reached', `${summary}; missing: ${listed(lost)}`];

    const reverted: string[] = [];
    for (const repo of holders) {
      const ids = await this.revertedIds(repo, targetOf.get(repo.name)!.ref);
      for (const commit of commits.values()) {
        if (commit.repo === repo && ids.some((id) => commit.sha.startsWith(id))) reverted.push(`${repo.name} ${short(commit.sha)}`);
      }
    }
    if (reverted.length > 0) return ['unknown', `reverted on ${onBranches}: ${listed(reverted)}; check by hand`];
    return ['reached', summary];
  }

  /** The remote commits whose subject carries the pull request's number; a mention in a message body does not count. */
  private async pullCommits(repo: RepoInfo, number: number): Promise<string[]> {
    // --grep looks at every line of a message, so the subject is checked again here.
    const log = await this.read(repo, ['log', '--remotes', '--format=%H %s', '-E', `--grep=^Merge pull request #${number} |\\(#${number}\\)$`]);
    return log.split('\n').flatMap((line) => {
      const [, sha, subject] = /^([0-9a-f]{40,64}) (.*)$/.exec(line) ?? [];
      return sha && (subject.startsWith(`Merge pull request #${number} `) || subject.endsWith(`(#${number})`)) ? [sha] : [];
    });
  }

  /** The ids, possibly shortened, that commits on the target say they revert. */
  private async revertedIds(repo: RepoInfo, target: string): Promise<string[]> {
    const bodies = await this.read(repo, ['log', target, '--format=%B', '--grep=This reverts commit ']);
    return [...bodies.matchAll(/This reverts commit ([0-9a-f]{4,64})\b/g)].map(([, id]) => id);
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
