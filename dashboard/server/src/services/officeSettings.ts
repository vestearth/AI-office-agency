import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import type { OfficeLink, OfficeSettings, OfficeSettingsView, ProjectSettings, RepoRule } from '@shared/officeSettings';
import { safeRefName } from './worktrees';
import type { WorktreePolicy } from './worktrees';

export const SETTINGS_FILE_NAME = 'office.dashboard.yaml';

const KNOWN_KEYS = ['projects', 'menu', 'links', 'prod_signals', 'agent_rules'];
const PREFIX = /^[A-Z][A-Z0-9]*$/;

export function emptyOfficeSettings(): OfficeSettings {
  return {
    source: null, projects: [], menu: { release: false, knowledgeDir: null, knowledgeScope: null },
    links: [], prodSignalsFile: null, agentRules: [], problems: [],
  };
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === 'string');

/** A list that carries a rule: never dropped silently. One string alone is a list of one; a wrong type or a bad entry is reported. */
function ruleList(raw: unknown, key: string, problems: string[]): string[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw === 'string') return raw.trim() ? [raw] : [];
  if (!Array.isArray(raw)) { problems.push(`${key}: must be a list of strings (ignored)`); return []; }
  const kept = raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  if (kept.length < raw.length) problems.push(`${key}: every entry must be a non-empty string (${raw.length - kept.length} ignored)`);
  return kept;
}

function parseRepos(raw: unknown, projectName: string, label: string, problems: string[]): RepoRule[] {
  const repos: RepoRule[] = [];
  asList(raw).forEach((r, j) => {
    const rule = isMap(r) ? r : {};
    const match = strings(rule.match);
    const startBranch = rule.start_branch;
    if (match.length === 0 || typeof startBranch !== 'string' || !safeRefName(startBranch)) {
      problems.push(`${label}.repos[${j}]: needs a non-empty match list and a valid start_branch (ignored)`);
      return;
    }
    const why = typeof rule.why === 'string' && rule.why
      ? rule.why
      : `${SETTINGS_FILE_NAME}: ${projectName} repositories matching ${match.join(', ')} start from ${startBranch}`;
    repos.push({ match, startBranch, why });
  });
  return repos;
}

function parseProjects(raw: unknown, problems: string[]): ProjectSettings[] {
  const projects: ProjectSettings[] = [];
  const owner = new Map<string, string>();
  asList(raw).forEach((p, i) => {
    const entry = isMap(p) ? p : {};
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) { problems.push(`projects[${i}]: name is required`); return; }
    const prefixes: string[] = [];
    for (const prefix of asList(entry.prefixes)) {
      if (typeof prefix !== 'string' || !PREFIX.test(prefix)) {
        problems.push(`projects[${i}]: prefix ${JSON.stringify(prefix)} is not an uppercase task prefix (ignored)`);
      } else if (owner.has(prefix)) {
        problems.push(`prefix "${prefix}" is listed under both "${owner.get(prefix)}" and "${name}"; "${owner.get(prefix)}" keeps it`);
      } else if (!prefixes.includes(prefix)) {
        owner.set(prefix, name);
        prefixes.push(prefix);
      }
    }
    projects.push({ name, prefixes, repos: parseRepos(entry.repos, name, `projects[${i}]`, problems), readOnlyRepos: ruleList(entry.read_only_repos, `projects[${i}].read_only_repos`, problems) });
  });
  return projects;
}

function parseLinks(raw: unknown, problems: string[]): OfficeLink[] {
  const links: OfficeLink[] = [];
  const used = new Set<string>();
  asList(raw).forEach((l, i) => {
    const entry = isMap(l) ? l : {};
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!label) { problems.push(`links[${i}]: label is required`); return; }
    const href = entry.href;
    let https = false;
    try { https = typeof href === 'string' && new URL(href).protocol === 'https:'; } catch { https = false; }
    if (!https) { problems.push(`links[${i}]: href must be an https URL`); return; }
    const base = label.toLowerCase().replace(/[^a-z0-9]/g, '-');
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    const link: OfficeLink = { id, label, href: href as string };
    if (typeof entry.title === 'string' && entry.title) link.title = entry.title;
    links.push(link);
  });
  return links;
}

/** A path from the settings file, resolved against the office root; null (with a problem) when it is not there. */
function resolveExisting(value: unknown, key: string, officeRoot: string, exists: (p: string) => boolean, problems: string[]): string | null {
  if (typeof value !== 'string' || !value) return null;
  const full = path.resolve(officeRoot, value);
  if (!exists(full)) { problems.push(`${key}: ${full} does not exist`); return null; }
  return full;
}

export function parseOfficeSettings(raw: unknown, officeRoot: string, source: string | null, exists: (p: string) => boolean = fs.existsSync): OfficeSettings {
  const settings = emptyOfficeSettings();
  settings.source = source;
  const doc = isMap(raw) ? raw : {};
  const problems = settings.problems;
  for (const key of Object.keys(doc)) {
    if (!KNOWN_KEYS.includes(key)) problems.push(`unknown key "${key}" (ignored)`);
  }
  settings.projects = parseProjects(doc.projects, problems);
  const menu = isMap(doc.menu) ? doc.menu : {};
  settings.menu = {
    release: menu.release === true,
    knowledgeDir: resolveExisting(menu.knowledge_dir, 'menu.knowledge_dir', officeRoot, exists, problems),
    knowledgeScope: typeof menu.knowledge_scope === 'string' ? menu.knowledge_scope : null,
  };
  settings.links = parseLinks(doc.links, problems);
  settings.prodSignalsFile = resolveExisting(doc.prod_signals, 'prod_signals', officeRoot, exists, problems);
  settings.agentRules = ruleList(doc.agent_rules, 'agent_rules', problems).map((r) => r.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  return settings;
}

/** file: an explicit path (DASHBOARD_SETTINGS_FILE); default <officeRoot>/office.dashboard.yaml. Never throws. */
export function loadOfficeSettings(officeRoot: string, file?: string): OfficeSettings {
  const target = file ?? path.join(officeRoot, SETTINGS_FILE_NAME);
  const failed = (message: string): OfficeSettings => ({ ...emptyOfficeSettings(), source: target, problems: [`${target}: ${message}`] });
  if (!fs.existsSync(target)) {
    const none = emptyOfficeSettings();
    if (file !== undefined) none.problems.push(`${target} does not exist`);
    return none;
  }
  let raw: unknown;
  try {
    raw = yaml.load(fs.readFileSync(target, 'utf8'));
  } catch (err) {
    return failed(`cannot be read: ${(err as Error).message.split('\n')[0]}`);
  }
  if (raw === undefined || raw === null) return { ...emptyOfficeSettings(), source: target };
  if (!isMap(raw)) return failed('must be a YAML mapping at the top level');
  return parseOfficeSettings(raw, officeRoot, target);
}

export function projectForPrefix(projects: ProjectSettings[], prefix: string): ProjectSettings | undefined {
  return projects.find((p) => p.prefixes.includes(prefix));
}

export function officeSettingsView(settings: OfficeSettings): OfficeSettingsView {
  return {
    projects: settings.projects.map((p) => ({ name: p.name, prefixes: p.prefixes })),
    menu: { release: settings.menu.release, knowledge: settings.menu.knowledgeDir !== null, signals: settings.prodSignalsFile !== null },
    links: settings.links,
    problems: settings.problems,
  };
}

/** The repository rules of every project, flattened in file order, for the worktree service. */
export function worktreePolicy(settings: OfficeSettings): WorktreePolicy {
  return {
    readOnlyRepos: settings.projects.flatMap((p) => p.readOnlyRepos),
    baseRules: settings.projects.flatMap((p) => p.repos.map((r) => ({ match: r.match, branch: r.startBranch, rule: r.why }))),
  };
}
