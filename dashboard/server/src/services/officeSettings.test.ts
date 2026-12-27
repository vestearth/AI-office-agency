import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { destinationBranch, destinationFor, emptyOfficeSettings, loadOfficeSettings, officeSettingsView, parseOfficeSettings, projectForPrefix, startRefusal, worktreePolicy } from './officeSettings';
import { REAL_OFFICE } from '../testing/officeFixture';

const OFFICE = '/office';
const parse = (raw: unknown, exists: (p: string) => boolean = () => true) =>
  parseOfficeSettings(raw, OFFICE, '/office/office.dashboard.yaml', exists);
const tmpOffice = () => fs.mkdtempSync(path.join(os.tmpdir(), 'office-settings-'));

test('no file: the dashboard runs with nothing configured and reports no problem', () => {
  assert.deepEqual(loadOfficeSettings(tmpOffice()), {
    source: null, name: 'AI Dev Office', timezone: null, projects: [], menu: { release: false, knowledgeDir: null, knowledgeScope: null },
    links: [], aiUsage: null, prodSignalsFile: null, agentRules: [], problems: [], ruleProblems: [],
  });
});

test('an empty file is an office with nothing configured; a settings path that was asked for and is missing says so', () => {
  const dir = tmpOffice();
  const file = path.join(dir, 'office.dashboard.yaml');
  fs.writeFileSync(file, '# nothing yet\n');
  const empty = loadOfficeSettings(dir);
  assert.deepEqual([empty.source, empty.projects, empty.problems], [file, [], []]);
  const asked = loadOfficeSettings(dir, path.join(dir, 'elsewhere.yaml'));
  assert.equal(asked.source, null);
  assert.deepEqual(asked.problems, [`settings file named by DASHBOARD_SETTINGS_FILE does not exist (${path.join(dir, 'elsewhere.yaml')})`]);
});

test('a full file is read into settings, paths resolved against the office root', () => {
  const s = parse({
    projects: [{
      name: 'Alpha', prefixes: ['AL', 'AX'], read_only_repos: ['alpha-ref'],
      repos: [{ match: ['alpha-*'], start_branch: 'staging' }, { match: ['alpha-web'], start_branch: 'main', why: 'web ships from main' }],
    }],
    menu: { release: true, knowledge_dir: '../notes', knowledge_scope: 'alpha' },
    links: [{ label: 'Status page', href: 'https://status.example.test/', title: 'Uptime' }],
    prod_signals: 'dashboard/config/prod-signals.yaml',
    agent_rules: ['Never touch the billing table.'],
  });
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.projects, [{
    name: 'Alpha', prefixes: ['AL', 'AX'], readOnlyRepos: ['alpha-ref'], releaseBranches: [],
    repos: [
      { match: ['alpha-*'], startBranch: 'staging', why: 'office.dashboard.yaml: Alpha repositories matching alpha-* start from staging', releaseBranches: null },
      { match: ['alpha-web'], startBranch: 'main', why: 'web ships from main', releaseBranches: null },
    ],
  }]);
  assert.deepEqual(s.menu, { release: true, knowledgeDir: '/notes', knowledgeScope: 'alpha' });
  assert.deepEqual(s.links, [{ id: 'status-page', label: 'Status page', href: 'https://status.example.test/', title: 'Uptime' }]);
  assert.equal(s.prodSignalsFile, '/office/dashboard/config/prod-signals.yaml');
  assert.deepEqual(s.agentRules, ['Never touch the billing table.']);
  assert.equal(projectForPrefix(s.projects, 'AX')?.name, 'Alpha');
  assert.equal(projectForPrefix(s.projects, 'ZZ'), undefined);
});

test('bad entries are dropped one by one, each with a problem line that names it', () => {
  const s = parse({
    projects: [
      { prefixes: ['NO'] },
      { name: 'A', prefixes: ['AA', 'bad', 7] },
      { name: 'B', prefixes: ['AA', 'BB'], repos: [{ match: [], start_branch: 'main' }, { match: ['b-*'], start_branch: '--force' }] },
    ],
    links: [{ label: 'Plain', href: 'http://plain.example.test/' }, { label: 'Script', href: 'javascript:alert(1)' }, { href: 'https://nolabel.example.test/' }],
    colour: 'blue',
  });
  assert.deepEqual(s.projects.map((p) => [p.name, p.prefixes, p.repos.length]), [['A', ['AA'], 0], ['B', ['BB'], 0]]);
  assert.deepEqual(s.links, []);
  // 1 nameless project, 2 bad prefixes, 1 shared prefix, 2 bad repo rules, 3 bad links, 1 unknown key.
  assert.equal(s.problems.length, 10);
  for (const text of [/projects\[0\]: name is required/, /"bad"/, /"AA" is listed under both "A" and "B"; "A" keeps it/,
    /links\[1\]: href must be an https URL/, /links\[2\]: label is required/, /unknown key "colour" \(ignored\)/]) {
    assert.ok(s.problems.some((p) => text.test(p)), String(text));
  }
});

test('a path that does not exist hides its page and says so', () => {
  const s = parse({ menu: { release: true, knowledge_dir: '../missing', knowledge_scope: 'x' }, prod_signals: 'nope.yaml' }, () => false);
  assert.equal(s.menu.knowledgeDir, null);
  assert.equal(s.prodSignalsFile, null);
  assert.match(s.problems.join('\n'), /menu\.knowledge_dir: \/missing does not exist/);
  assert.match(s.problems.join('\n'), /prod_signals: \/office\/nope\.yaml does not exist/);
});

test('a file that is not valid YAML, or not a mapping, leaves the dashboard running without settings and says why', () => {
  const dir = tmpOffice();
  for (const body of ['projects: [unclosed', '- just\n- a list\n']) {
    fs.writeFileSync(path.join(dir, 'office.dashboard.yaml'), body);
    const s = loadOfficeSettings(dir);
    assert.deepEqual([s.projects, s.links, s.menu.release, s.prodSignalsFile], [[], [], false, null]);
    assert.equal(s.problems.length, 1);
    assert.match(s.problems[0], /office\.dashboard\.yaml/);
  }
});

test('the client view carries names and switches, never a filesystem path', () => {
  const view = officeSettingsView(parse({
    projects: [{ name: 'Alpha', prefixes: ['AL'], repos: [{ match: ['alpha-*'], start_branch: 'main' }] }],
    menu: { release: true, knowledge_dir: '../notes' }, prod_signals: 'p.yaml',
  }));
  assert.deepEqual(view, { name: 'AI Dev Office', projects: [{ name: 'Alpha', prefixes: ['AL'] }], menu: { release: true, knowledge: true, signals: true, usage: false }, links: [], problems: [] });
});

const REAL_FILE = path.join(REAL_OFFICE, 'office.dashboard.yaml');
test("this office's own settings file, when it has one, reads without a problem",
  { skip: !fs.existsSync(REAL_FILE) && 'this office has no office.dashboard.yaml' }, () => {
    // CI and a git worktree hold the office alone: a sibling such as the knowledge folder is not there.
    const real = loadOfficeSettings(REAL_OFFICE);
    assert.deepEqual(real.problems.filter((p) => !/^menu\.knowledge_dir: .* does not exist$/.test(p)), []);
    assert.deepEqual(real.ruleProblems, []);
  });

test('worktreePolicy flattens the projects in file order', () => {
  const policy = worktreePolicy(parse({ projects: [
    { name: 'A', prefixes: ['AA'], read_only_repos: ['a-ref'], repos: [{ match: ['a-web'], start_branch: 'main', why: 'web' }, { match: ['a-*'], start_branch: 'staging', why: 'services' }] },
    { name: 'B', prefixes: ['BB'], read_only_repos: ['b-ref'], repos: [{ match: ['b-*'], start_branch: 'main', why: 'b' }] },
  ] }));
  assert.deepEqual(policy, { readOnlyRepos: ['a-ref', 'b-ref'], baseRules: [
    { match: ['a-web'], branch: 'main', rule: 'web' }, { match: ['a-*'], branch: 'staging', rule: 'services' }, { match: ['b-*'], branch: 'main', rule: 'b' },
  ] });
});

test('a list that carries a rule is never dropped silently: one name alone is a list of one, anything else says so', () => {
  const one = parse({ projects: [{ name: 'A', prefixes: ['AA'], read_only_repos: 'a-ref' }], agent_rules: 'Rule one.' });
  assert.deepEqual([one.projects[0].readOnlyRepos, one.agentRules, one.problems], [['a-ref'], ['Rule one.'], []]);
  const bad = parse({
    projects: [
      { name: 'A', prefixes: ['AA'], read_only_repos: { repo: 'a-ref' } },
      { name: 'B', prefixes: ['BB'], read_only_repos: ['b-ref', 7] },
    ],
    agent_rules: 42,
  });
  assert.deepEqual([bad.projects[0].readOnlyRepos, bad.projects[1].readOnlyRepos, bad.agentRules], [[], ['b-ref'], []]);
  assert.equal(bad.problems.length, 3);
  for (const text of [/projects\[0\]\.read_only_repos: must be a list of strings \(ignored\)/,
    /projects\[1\]\.read_only_repos: every entry must be a non-empty string \(1 ignored\)/,
    /agent_rules: must be a list of strings \(ignored\)/]) {
    assert.ok(bad.problems.some((p) => text.test(p)), String(text));
  }
});

test('a mistake that loses a rule is one problem, and a rule problem', () => {
  const cases: [string, unknown, string][] = [
    ['projects as a mapping', { projects: { alpha: { prefixes: ['AL'] } } }, 'projects: must be a list (ignored)'],
    ['a project that is not a mapping', { projects: ['alpha'] }, 'projects[0]: must be a mapping (ignored)'],
    ['a project with no name', { projects: [{ prefixes: ['AL'] }] }, 'projects[0]: name is required'],
    ['repos as a mapping', { projects: [{ name: 'Alpha', repos: { match: ['alpha-*'], start_branch: 'main' } }] }, 'projects[0].repos: must be a list (ignored)'],
    ['a repos entry that is not a mapping', { projects: [{ name: 'Alpha', repos: ['alpha-*'] }] }, 'projects[0].repos[0]: must be a mapping (ignored)'],
    ['a repos entry with no branch', { projects: [{ name: 'Alpha', repos: [{ match: ['alpha-*'] }] }] }, 'projects[0].repos[0]: needs a non-empty match list and a valid start_branch (ignored)'],
    ['a misspelt project key', { projects: [{ name: 'Alpha', readonly_repos: ['demo-repo'] }] }, 'projects[0]: unknown key "readonly_repos" (ignored)'],
    ['a misspelt repos key', { projects: [{ name: 'Alpha', repos: [{ match: ['alpha-*'], start_branch: 'main', reason: 'x' }] }] }, 'projects[0].repos[0]: unknown key "reason" (ignored)'],
    ['agent_rules nested under menu', { menu: { agent_rules: ['Rule one.'] } }, 'menu: unknown key "agent_rules" (ignored)'],
    ['an unknown key in a link', { links: [{ label: 'Alpha', href: 'https://alpha.example.test/', read_only_repos: ['demo-repo'] }] }, 'links[0]: unknown key "read_only_repos" (ignored)'],
    ['an unknown key at the top', { agent_rule: ['Rule one.'] }, 'unknown key "agent_rule" (ignored)'],
    ['a blank read-only list', { projects: [{ name: 'Alpha', read_only_repos: ' ' }] }, 'projects[0].read_only_repos: must not be blank (ignored)'],
    ['a blank agent rule', { agent_rules: '' }, 'agent_rules: must not be blank (ignored)'],
  ];
  for (const [what, raw, problem] of cases) {
    const s = parse(raw);
    assert.deepEqual([s.problems, s.ruleProblems], [[problem], [problem]], what);
  }
});

test('a mistake that loses no rule is a problem and not a rule problem', () => {
  const cases: [string, unknown, string][] = [
    ['a bad link', { links: [{ label: 'Alpha', href: 'http://alpha.example.test/' }] }, 'links[0]: href must be an https URL'],
    ['a link that is not a mapping', { links: ['https://alpha.example.test/'] }, 'links[0]: must be a mapping (ignored)'],
    ['links as a mapping', { links: { label: 'Alpha' } }, 'links: must be a list (ignored)'],
    ['a bad prefix', { projects: [{ name: 'Alpha', prefixes: ['al'] }] }, 'projects[0]: prefix "al" is not an uppercase task prefix (ignored)'],
    ['prefixes as one string', { projects: [{ name: 'Alpha', prefixes: 'AL' }] }, 'projects[0].prefixes: must be a list (ignored)'],
    ['two projects with one name', { projects: [{ name: 'Alpha' }, { name: 'Beta' }, { name: 'Alpha' }] }, 'projects[0] and projects[2] have the same name "Alpha"'],
    ['menu as a list', { menu: ['release'] }, 'menu: must be a mapping (ignored)'],
    ['release as text', { menu: { release: 'yes' } }, 'menu.release: must be true or false (ignored)'],
    ['a knowledge folder that is not text', { menu: { knowledge_dir: 7 } }, 'menu.knowledge_dir: must be a non-empty string (ignored)'],
    ['a blank knowledge scope', { menu: { knowledge_scope: '' } }, 'menu.knowledge_scope: must be a non-empty string (ignored)'],
    ['a signals file that is not text', { prod_signals: ['p.yaml'] }, 'prod_signals: must be a non-empty string (ignored)'],
  ];
  for (const [what, raw, problem] of cases) {
    const s = parse(raw);
    assert.deepEqual([s.problems, s.ruleProblems], [[problem], []], what);
  }
  assert.deepEqual(parse({ projects: [{ name: 'Alpha' }, { name: 'Alpha' }] }).projects.map((p) => p.name), ['Alpha', 'Alpha']);
});

test('a start_branch written with the remote keeps its rule, without the remote', () => {
  const s = parse({ projects: [{ name: 'Alpha', repos: [{ match: ['alpha-*'], start_branch: 'origin/staging' }] }] });
  assert.deepEqual([s.projects[0].repos[0].startBranch, s.problems], ['staging', []]);
});

test('a file that cannot be used is a rule problem that leads with the reason and ends with the path', () => {
  const dir = tmpOffice();
  const file = path.join(dir, 'office.dashboard.yaml');
  const only = (s: ReturnType<typeof loadOfficeSettings>) => {
    assert.equal(s.problems.length, 1);
    assert.deepEqual(s.ruleProblems, s.problems);
    return s.problems[0];
  };
  fs.writeFileSync(file, 'projects: [unclosed');
  const unreadable = only(loadOfficeSettings(dir));
  assert.match(unreadable, /^settings file cannot be read: [^\n]+ \([^\n]+\)$/);
  assert.ok(unreadable.endsWith(` (${file})`));
  fs.writeFileSync(file, '- just\n- a list\n');
  assert.equal(only(loadOfficeSettings(dir)), `settings file must be a YAML mapping at the top level (${file})`);
  const missing = path.join(dir, 'elsewhere.yaml');
  assert.equal(only(loadOfficeSettings(dir, missing)), `settings file named by DASHBOARD_SETTINGS_FILE does not exist (${missing})`);
});

test('no agent may start while a declared rule may be missing; an office with no file or no rule problem may', () => {
  assert.equal(startRefusal(loadOfficeSettings(tmpOffice())), null);
  assert.equal(startRefusal(parse({ links: { label: 'Alpha' } })), null);
  assert.equal(startRefusal(parse({ agent_rules: 42 })),
    'Office settings need fixing before an agent can start: agent_rules: must be a list of strings (ignored)');
  assert.equal(startRefusal(parse({ agent_rule: ['Rule one.'], projects: 'alpha', links: 7, agent_rules: 42 })),
    'Office settings need fixing before an agent can start: unknown key "agent_rule" (ignored) (and 2 more)');
});

test('office.timezone and projects[].release_branches are read', () => {
  const s = parseOfficeSettings({ office: { timezone: 'Asia/Tokyo' }, projects: [{ name: 'Beta', prefixes: ['BE'], release_branches: ['main', 'origin/staging', 'prod'] }] }, '/o', '/o/f', () => true);
  assert.equal(s.timezone, 'Asia/Tokyo');
  assert.deepEqual(s.projects[0].releaseBranches, ['main', 'staging', 'prod']);
  assert.equal(destinationBranch(s.projects[0]), 'prod');
  assert.deepEqual(s.problems, []);
});
test('a bad timezone or branch name is reported and ignored, and stops no agent', () => {
  const s = parseOfficeSettings({ office: { timezone: 'Mars/Olympus' }, projects: [{ name: 'Beta', release_branches: ['main', 'bad..name'] }] }, '/o', '/o/f', () => true);
  assert.equal(s.timezone, null);
  assert.deepEqual(s.projects[0].releaseBranches, []);
  assert.deepEqual(s.problems, ['office.timezone: "Mars/Olympus" is not a time zone this machine knows (ignored)', 'projects[0].release_branches: every entry must be a branch name (ignored)']);
  assert.deepEqual(s.ruleProblems, []);
});
test('no settings: no timezone, no destination', () => {
  assert.equal(emptyOfficeSettings().timezone, null);
  assert.equal(destinationBranch(undefined), null);
});
test('an unknown key under office is a rule problem, like any unknown key', () => {
  const s = parseOfficeSettings({ office: { tz: 'x' } }, '/o', '/o/f', () => true);
  assert.deepEqual(s.ruleProblems, ['office: unknown key "tz" (ignored)']);
});

test('office.name is read, trimmed, and shown in the view', () => {
  const s = parse({ office: { name: '  Alpha Office ' } });
  assert.equal(s.name, 'Alpha Office');
  assert.equal(officeSettingsView(s).name, 'Alpha Office');
  assert.deepEqual(s.problems, []);
});

test('office.name falls back to AI Dev Office and notes a bad value', () => {
  const unset = parse({ office: { timezone: 'Asia/Tokyo' } });
  assert.equal(unset.name, 'AI Dev Office');
  assert.deepEqual(unset.problems, []);
  for (const bad of ['', '   ', 'x'.repeat(41), 'two\nlines', 42]) {
    const s = parse({ office: { name: bad } });
    assert.equal(s.name, 'AI Dev Office', JSON.stringify(bad));
    assert.equal(s.problems.length, 1, JSON.stringify(bad));
    assert.deepEqual(s.ruleProblems, [], JSON.stringify(bad));
  }
  assert.equal(parse({ office: { name: 'x'.repeat(40) } }).name, 'x'.repeat(40));
});

test('a repo group may carry its own release_branches', () => {
  const s = parse({ projects: [{ name: 'Alpha', prefixes: ['AL'], repos: [
    { match: ['svc-lib'], start_branch: 'main', why: 'x', release_branches: ['main'] },
    { match: ['svc-*'], start_branch: 'staging', why: 'x', release_branches: ['staging', 'origin/prod'] },
    { match: ['other-*'], start_branch: 'main', why: 'x' },
  ] }] });
  assert.deepEqual(s.projects[0].repos.map((r) => r.releaseBranches), [['main'], ['staging', 'prod'], null]);
  assert.deepEqual(s.problems, []);
});

test('release_branches in a repo group with a non-branch entry is ignored with a note', () => {
  const s = parse({ projects: [{ name: 'Alpha', prefixes: ['AL'], repos: [
    { match: ['svc-*'], start_branch: 'main', why: 'x', release_branches: ['main', 'bad..name'] },
  ] }] });
  assert.equal(s.projects[0].repos[0].releaseBranches, null);
  assert.deepEqual(s.problems, ['projects[0].repos[0].release_branches: every entry must be a branch name (ignored)']);
  assert.deepEqual(s.ruleProblems, []);
});

test("destinationFor picks the repo group's last branch, then the project's", () => {
  const withProject = parse({ projects: [{ name: 'Alpha', prefixes: ['AL'], release_branches: ['main', 'staging'], repos: [
    { match: ['svc-lib'], start_branch: 'main', why: 'x', release_branches: ['main'] },
    { match: ['svc-*'], start_branch: 'staging', why: 'x', release_branches: ['staging', 'prod'] },
    { match: ['unset-*'], start_branch: 'main', why: 'x' },
  ] }] }).projects[0];
  assert.equal(destinationFor(withProject, 'svc-lib'), 'main');
  assert.equal(destinationFor(withProject, 'svc-api'), 'prod');
  assert.equal(destinationFor(withProject, 'unset-one'), 'staging');
  assert.equal(destinationFor(withProject, 'nothing-matches'), 'staging');
  const bare = parse({ projects: [{ name: 'Beta', prefixes: ['BE'], repos: [{ match: ['unset-*'], start_branch: 'main', why: 'x' }] }] }).projects[0];
  assert.equal(destinationFor(bare, 'unset-one'), null);
  assert.equal(destinationFor(bare, 'nothing-matches'), null);
});

test("the repository's own office.dashboard.yaml loads without problems and gives the planned destinations",
  { skip: !fs.existsSync(REAL_FILE) && 'this office has no office.dashboard.yaml' }, () => {
    const real = loadOfficeSettings(REAL_OFFICE);
    assert.deepEqual(real.problems.filter((p) => !/^menu\.knowledge_dir: .* does not exist$/.test(p)), []);
    const games = real.projects.find((p) => p.name === 'Games Labs')!;
    const slip = real.projects.find((p) => p.name === 'VerifySlip')!;
    assert.deepEqual(
      ['shared-lib', 'Games-Labs-backoffice', 'Games-Labs-Wallet', 'api-gateway'].map((r) => destinationFor(games, r)),
      ['main', 'prod', 'prod', 'prod'],
    );
    assert.equal(destinationFor(slip, 'slip-api'), 'prod');
    assert.equal(real.name, 'AI Dev Office');
  });

test('ai_usage is null when the section is absent, and the menu hides usage', () => {
  const s = parse({ projects: [] });
  assert.equal(s.aiUsage, null);
  assert.deepEqual(s.problems, []);
  assert.equal(officeSettingsView(s).menu.usage, false);
});

test('ai_usage reads tools, share and prices', () => {
  const s = parse({ ai_usage: { tools: ['claude', 'grok'], share: true, prices: { 'model-a': { input: 3, cache_read: 0.3, output: 15 } } } });
  assert.deepEqual(s.aiUsage, { tools: ['claude', 'grok'], share: true, prices: { 'model-a': { input: 3, cacheRead: 0.3, output: 15 } } });
  assert.deepEqual(s.problems, []);
  assert.equal(officeSettingsView(s).menu.usage, true);
});

test('unknown and repeated tools are dropped with a note', () => {
  const s = parse({ ai_usage: { tools: ['claude', 'gemini', 'claude'] } });
  assert.deepEqual(s.aiUsage?.tools, ['claude']);
  assert.equal(s.problems.length, 2);
  assert.match(s.problems[0], /ai_usage\.tools: "gemini" is not a tool/);
  assert.match(s.problems[1], /ai_usage\.tools: "claude" is listed more than once/);
  assert.deepEqual(s.ruleProblems, []);
});

test('share that is not a boolean falls back to false with a note', () => {
  const s = parse({ ai_usage: { tools: ['claude'], share: 'yes' } });
  assert.equal(s.aiUsage?.share, false);
  assert.deepEqual(s.problems, ['ai_usage.share: must be true or false (ignored)']);
  assert.equal(parse({ ai_usage: { tools: ['claude'] } }).aiUsage?.share, false);
});

test("a price that is negative or not a number is dropped with a note; the model's other prices stay", () => {
  const s = parse({ ai_usage: { tools: ['claude'], prices: { 'model-a': { input: -1, output: 'free', cache_read: 0.3, cache_write: 3.75, cache_write_1h: 6, bogus: 1 } } } });
  assert.deepEqual(s.aiUsage?.prices, { 'model-a': { cacheRead: 0.3, cacheWrite: 3.75, cacheWrite1h: 6 } });
  assert.deepEqual(s.problems, [
    'ai_usage.prices.model-a.input: must be a number of at least 0 (ignored)',
    'ai_usage.prices.model-a.output: must be a number of at least 0 (ignored)',
    'ai_usage.prices.model-a: unknown key "bogus" (ignored)',
  ]);
  assert.deepEqual(s.ruleProblems, []);
});

test('an empty tools list hides the menu entry', () => {
  const s = parse({ ai_usage: { tools: [] } });
  assert.deepEqual(s.aiUsage, { tools: [], share: false, prices: {} });
  assert.equal(officeSettingsView(s).menu.usage, false);
});

test("the repository's own office.dashboard.yaml enables the three tools and reads without a note",
  { skip: !fs.existsSync(REAL_FILE) && 'this office has no office.dashboard.yaml' }, () => {
    const real = loadOfficeSettings(REAL_OFFICE);
    assert.deepEqual(real.aiUsage?.tools, ['claude', 'codex', 'grok']);
    assert.equal(real.aiUsage?.share, false);
    assert.deepEqual(real.problems.filter((p) => p.startsWith('ai_usage')), []);
  });
