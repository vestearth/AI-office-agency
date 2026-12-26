import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import type { AiUsageSettings, OfficeLink, OfficeSettings, OfficeSettingsView, ProjectSettings, RepoRule } from '@shared/officeSettings';
import { USAGE_TOOLS } from '../../../shared/usage';
import type { ModelPrice, UsageTool } from '@shared/usage';
import { globMatches, safeRefName } from './worktrees';
import { isTimeZone } from './officeTime';
import type { WorktreePolicy } from './worktrees';

export const SETTINGS_FILE_NAME = 'office.dashboard.yaml';
export const DEFAULT_OFFICE_NAME = 'AI Dev Office';
const MAX_OFFICE_NAME = 40;

const KNOWN_KEYS = ['office', 'projects', 'menu', 'links', 'prod_signals', 'agent_rules', 'ai_usage'];
const AI_USAGE_KEYS = ['tools', 'share', 'prices'];
const PRICE_KEYS: Record<string, keyof ModelPrice> = { input: 'input', cache_read: 'cacheRead', cache_write: 'cacheWrite', cache_write_1h: 'cacheWrite1h', output: 'output' };
const PROJECT_KEYS = ['name', 'prefixes', 'repos', 'read_only_repos', 'release_branches'];
const OFFICE_KEYS = ['name', 'timezone'];
const REPO_KEYS = ['match', 'start_branch', 'why', 'release_branches'];
const MENU_KEYS = ['release', 'knowledge_dir', 'knowledge_scope'];
const LINK_KEYS = ['label', 'href', 'title'];
const PREFIX = /^[A-Z][A-Z0-9]*$/;

export function emptyOfficeSettings(): OfficeSettings {
  return {
    source: null, name: DEFAULT_OFFICE_NAME, timezone: null, projects: [], menu: { release: false, knowledgeDir: null, knowledgeScope: null },
    links: [], aiUsage: null, prodSignalsFile: null, agentRules: [], problems: [], ruleProblems: [],
  };
}

/** Where the parser records what it drops: note for any problem, rule for one that may have dropped a declared rule. */
interface Report { note(message: string): void; rule(message: string): void }
const reportInto = (settings: OfficeSettings): Report => ({
  note: (message) => { settings.problems.push(message); },
  rule: (message) => { settings.problems.push(message); settings.ruleProblems.push(message); },
});

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
/** A key with nothing after it (YAML null) reads as a key that is not there. */
const absent = (v: unknown): v is undefined | null => v === undefined || v === null;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string');

function listAt(raw: unknown, key: string, problem: (message: string) => void): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!absent(raw)) problem(`${key}: must be a list (ignored)`);
  return [];
}

function textAt(raw: unknown, key: string, report: Report): string | null {
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (!absent(raw)) report.note(`${key}: must be a non-empty string (ignored)`);
  return null;
}

/** An unknown key is a rule problem wherever it is: it may be a misspelt or misplaced rule key. */
function checkKeys(entry: Record<string, unknown>, known: string[], place: string, report: Report): void {
  for (const key of Object.keys(entry)) {
    if (!known.includes(key)) report.rule(`${place ? `${place}: ` : ''}unknown key "${key}" (ignored)`);
  }
}

/** A list that carries a rule: never dropped silently. One string alone is a list of one; a blank, a wrong type or a bad entry is reported. */
function ruleList(raw: unknown, key: string, report: Report): string[] {
  if (absent(raw)) return [];
  if (typeof raw === 'string') {
    if (raw.trim()) return [raw];
    report.rule(`${key}: must not be blank (ignored)`);
    return [];
  }
  if (!Array.isArray(raw)) { report.rule(`${key}: must be a list of strings (ignored)`); return []; }
  const kept = raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  if (kept.length < raw.length) report.rule(`${key}: every entry must be a non-empty string (${raw.length - kept.length} ignored)`);
  return kept;
}

function parseRepos(raw: unknown, projectName: string, label: string, report: Report): RepoRule[] {
  const repos: RepoRule[] = [];
  listAt(raw, `${label}.repos`, report.rule).forEach((rule, j) => {
    const place = `${label}.repos[${j}]`;
    if (!isMap(rule)) { report.rule(`${place}: must be a mapping (ignored)`); return; }
    checkKeys(rule, REPO_KEYS, place, report);
    const match = strings(rule.match);
    // Written with the remote (origin/staging) it means the same branch: worktrees.ts adds origin/ itself.
    const startBranch = typeof rule.start_branch === 'string' ? rule.start_branch.replace(/^origin\//, '') : '';
    if (match.length === 0 || !safeRefName(startBranch)) {
      report.rule(`${place}: needs a non-empty match list and a valid start_branch (ignored)`);
      return;
    }
    const why = typeof rule.why === 'string' && rule.why
      ? rule.why
      : `${SETTINGS_FILE_NAME}: ${projectName} repositories matching ${match.join(', ')} start from ${startBranch}`;
    const releaseBranches = absent(rule.release_branches) ? null : parseReleaseBranches(rule.release_branches, place, report);
    repos.push({ match, startBranch, why, releaseBranches: releaseBranches && releaseBranches.length > 0 ? releaseBranches : null });
  });
  return repos;
}

/** Branch names a change passes through; one bad entry drops the whole list, since a shortened path would name the wrong destination. */
function parseReleaseBranches(raw: unknown, place: string, report: Report): string[] {
  if (absent(raw)) return [];
  const branches = Array.isArray(raw)
    ? raw.map((x) => (typeof x === 'string' ? x.replace(/^origin\//, '') : null))
    : null;
  if (branches === null || !branches.every((b): b is string => b !== null && safeRefName(b))) {
    report.note(`${place}.release_branches: every entry must be a branch name (ignored)`);
    return [];
  }
  return branches;
}

function parseOfficeName(raw: unknown, report: Report): string {
  if (absent(raw)) return DEFAULT_OFFICE_NAME;
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name === '' || name.length > MAX_OFFICE_NAME || /[\r\n]/.test(name)) {
    report.note(`office.name: must be one line of 1-${MAX_OFFICE_NAME} characters (ignored)`);
    return DEFAULT_OFFICE_NAME;
  }
  return name;
}

function parseOffice(raw: unknown, report: Report): { name: string; timezone: string | null } {
  if (absent(raw)) return { name: DEFAULT_OFFICE_NAME, timezone: null };
  if (!isMap(raw)) { report.rule('office: must be a mapping (ignored)'); return { name: DEFAULT_OFFICE_NAME, timezone: null }; }
  checkKeys(raw, OFFICE_KEYS, 'office', report);
  const name = parseOfficeName(raw.name, report);
  const zone = textAt(raw.timezone, 'office.timezone', report);
  if (zone === null) return { name, timezone: null };
  if (!isTimeZone(zone)) {
    report.note(`office.timezone: ${JSON.stringify(zone)} is not a time zone this machine knows (ignored)`);
    return { name, timezone: null };
  }
  return { name, timezone: zone };
}

/** The last release branch of a project: where a change ends up; null when none is set. */
export function destinationBranch(project: ProjectSettings | undefined): string | null {
  const branches = project?.releaseBranches ?? [];
  return branches.length > 0 ? branches[branches.length - 1] : null;
}

/** Where a change in one repository ends up: its group's last release branch, else the project's; null when neither is set. */
export function destinationFor(project: ProjectSettings, repo: string): string | null {
  const rule = project.repos.find((r) => r.match.some((m) => globMatches(m, repo)));
  const branches = rule?.releaseBranches ?? null;
  if (branches !== null && branches.length > 0) return branches[branches.length - 1];
  return destinationBranch(project);
}

function parseProjects(raw: unknown, report: Report): ProjectSettings[] {
  const projects: ProjectSettings[] = [];
  const owner = new Map<string, string>();
  const firstAt = new Map<string, number>();
  listAt(raw, 'projects', report.rule).forEach((entry, i) => {
    const place = `projects[${i}]`;
    if (!isMap(entry)) { report.rule(`${place}: must be a mapping (ignored)`); return; }
    checkKeys(entry, PROJECT_KEYS, place, report);
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) { report.rule(`${place}: name is required`); return; }
    const first = firstAt.get(name);
    if (first === undefined) firstAt.set(name, i);
    else report.note(`projects[${first}] and ${place} have the same name "${name}"`);
    const prefixes: string[] = [];
    for (const prefix of listAt(entry.prefixes, `${place}.prefixes`, report.note)) {
      if (typeof prefix !== 'string' || !PREFIX.test(prefix)) {
        report.note(`${place}: prefix ${JSON.stringify(prefix)} is not an uppercase task prefix (ignored)`);
      } else if (owner.has(prefix)) {
        report.note(`prefix "${prefix}" is listed under both "${owner.get(prefix)}" and "${name}"; "${owner.get(prefix)}" keeps it`);
      } else if (!prefixes.includes(prefix)) {
        owner.set(prefix, name);
        prefixes.push(prefix);
      }
    }
    projects.push({ name, prefixes, repos: parseRepos(entry.repos, name, place, report), readOnlyRepos: ruleList(entry.read_only_repos, `${place}.read_only_repos`, report), releaseBranches: parseReleaseBranches(entry.release_branches, place, report) });
  });
  return projects;
}

function parseLinks(raw: unknown, report: Report): OfficeLink[] {
  const links: OfficeLink[] = [];
  const used = new Set<string>();
  listAt(raw, 'links', report.note).forEach((entry, i) => {
    const place = `links[${i}]`;
    if (!isMap(entry)) { report.note(`${place}: must be a mapping (ignored)`); return; }
    checkKeys(entry, LINK_KEYS, place, report);
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!label) { report.note(`${place}: label is required`); return; }
    const href = entry.href;
    let https = false;
    try { https = typeof href === 'string' && new URL(href).protocol === 'https:'; } catch { https = false; }
    if (!https) { report.note(`${place}: href must be an https URL`); return; }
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

/** Dollars per million tokens for each model; a bad value is dropped and the model's other prices stay. */
function parsePrices(raw: unknown, report: Report): Record<string, ModelPrice> {
  const prices: Record<string, ModelPrice> = {};
  if (absent(raw)) return prices;
  if (!isMap(raw)) { report.note('ai_usage.prices: must be a mapping (ignored)'); return prices; }
  for (const [model, entry] of Object.entries(raw)) {
    const place = `ai_usage.prices.${model}`;
    if (!isMap(entry)) { report.note(`${place}: must be a mapping (ignored)`); continue; }
    const price: ModelPrice = {};
    for (const [key, value] of Object.entries(entry)) {
      const field = PRICE_KEYS[key];
      if (field === undefined) { report.note(`${place}: unknown key "${key}" (ignored)`); continue; }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        report.note(`${place}.${key}: must be a number of at least 0 (ignored)`);
        continue;
      }
      price[field] = value;
    }
    prices[model] = price;
  }
  return prices;
}

/** Never a rule problem: nothing here can drop a rule an agent must follow. */
function parseAiUsage(raw: unknown, report: Report): AiUsageSettings | null {
  if (absent(raw)) return null;
  if (!isMap(raw)) { report.note('ai_usage: must be a mapping (ignored)'); return null; }
  for (const key of Object.keys(raw)) {
    if (!AI_USAGE_KEYS.includes(key)) report.note(`ai_usage: unknown key "${key}" (ignored)`);
  }
  const tools: UsageTool[] = [];
  for (const tool of listAt(raw.tools, 'ai_usage.tools', report.note)) {
    const known = USAGE_TOOLS.find((t) => t === tool);
    if (known === undefined) report.note(`ai_usage.tools: ${JSON.stringify(tool)} is not a tool the dashboard reads (ignored)`);
    else if (tools.includes(known)) report.note(`ai_usage.tools: "${known}" is listed more than once (ignored)`);
    else tools.push(known);
  }
  if (!absent(raw.share) && typeof raw.share !== 'boolean') report.note('ai_usage.share: must be true or false (ignored)');
  return { tools, share: raw.share === true, prices: parsePrices(raw.prices, report) };
}

function parseMenu(raw: unknown, officeRoot: string, exists: (p: string) => boolean, report: Report): OfficeSettings['menu'] {
  const menu = isMap(raw) ? raw : {};
  if (!isMap(raw) && !absent(raw)) report.note('menu: must be a mapping (ignored)');
  checkKeys(menu, MENU_KEYS, 'menu', report);
  if (!absent(menu.release) && typeof menu.release !== 'boolean') report.note('menu.release: must be true or false (ignored)');
  return {
    release: menu.release === true,
    knowledgeDir: resolveExisting(menu.knowledge_dir, 'menu.knowledge_dir', officeRoot, exists, report),
    knowledgeScope: textAt(menu.knowledge_scope, 'menu.knowledge_scope', report),
  };
}

/** A path from the settings file, resolved against the office root; null (with a problem) when it is not there. */
function resolveExisting(raw: unknown, key: string, officeRoot: string, exists: (p: string) => boolean, report: Report): string | null {
  const value = textAt(raw, key, report);
  if (value === null) return null;
  const full = path.resolve(officeRoot, value);
  if (!exists(full)) { report.note(`${key}: ${full} does not exist`); return null; }
  return full;
}

export function parseOfficeSettings(raw: unknown, officeRoot: string, source: string | null, exists: (p: string) => boolean = fs.existsSync): OfficeSettings {
  const settings = emptyOfficeSettings();
  settings.source = source;
  const doc = isMap(raw) ? raw : {};
  const report = reportInto(settings);
  checkKeys(doc, KNOWN_KEYS, '', report);
  const office = parseOffice(doc.office, report);
  settings.name = office.name;
  settings.timezone = office.timezone;
  settings.projects = parseProjects(doc.projects, report);
  settings.menu = parseMenu(doc.menu, officeRoot, exists, report);
  settings.links = parseLinks(doc.links, report);
  settings.aiUsage = parseAiUsage(doc.ai_usage, report);
  settings.prodSignalsFile = resolveExisting(doc.prod_signals, 'prod_signals', officeRoot, exists, report);
  settings.agentRules = ruleList(doc.agent_rules, 'agent_rules', report).map((r) => r.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  return settings;
}

/** file: an explicit path (DASHBOARD_SETTINGS_FILE); default <officeRoot>/office.dashboard.yaml. Never throws. */
export function loadOfficeSettings(officeRoot: string, file?: string): OfficeSettings {
  const target = file ?? path.join(officeRoot, SETTINGS_FILE_NAME);
  const failed = (reason: string, source: string | null = target): OfficeSettings => {
    const settings = { ...emptyOfficeSettings(), source };
    reportInto(settings).rule(`${reason} (${target})`);
    return settings;
  };
  if (!fs.existsSync(target)) {
    return file === undefined ? emptyOfficeSettings() : failed('settings file named by DASHBOARD_SETTINGS_FILE does not exist', null);
  }
  let raw: unknown;
  try {
    raw = yaml.load(fs.readFileSync(target, 'utf8'));
  } catch (err) {
    return failed(`settings file cannot be read: ${(err as Error).message.split('\n')[0]}`);
  }
  if (raw === undefined || raw === null) return { ...emptyOfficeSettings(), source: target };
  if (!isMap(raw)) return failed('settings file must be a YAML mapping at the top level');
  return parseOfficeSettings(raw, officeRoot, target);
}

export function projectForPrefix(projects: ProjectSettings[], prefix: string): ProjectSettings | undefined {
  return projects.find((p) => p.prefixes.includes(prefix));
}

export function officeSettingsView(settings: OfficeSettings): OfficeSettingsView {
  return {
    name: settings.name,
    projects: settings.projects.map((p) => ({ name: p.name, prefixes: p.prefixes })),
    menu: { release: settings.menu.release, knowledge: settings.menu.knowledgeDir !== null, signals: settings.prodSignalsFile !== null, usage: settings.aiUsage !== null && settings.aiUsage.tools.length > 0 },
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

/** Why no agent may start in this office now; null when one may. */
export function startRefusal(settings: OfficeSettings): string | null {
  const [first, ...others] = settings.ruleProblems;
  if (first === undefined) return null;
  return `Office settings need fixing before an agent can start: ${first}${others.length ? ` (and ${others.length} more)` : ''}`;
}
