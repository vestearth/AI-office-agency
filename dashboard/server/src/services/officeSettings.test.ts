import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadOfficeSettings, officeSettingsView, parseOfficeSettings, projectForPrefix, worktreePolicy } from './officeSettings';
import { REAL_OFFICE } from '../testing/officeFixture';

const OFFICE = '/office';
const parse = (raw: unknown, exists: (p: string) => boolean = () => true) =>
  parseOfficeSettings(raw, OFFICE, '/office/office.dashboard.yaml', exists);
const tmpOffice = () => fs.mkdtempSync(path.join(os.tmpdir(), 'office-settings-'));

test('no file: the dashboard runs with nothing configured and reports no problem', () => {
  assert.deepEqual(loadOfficeSettings(tmpOffice()), {
    source: null, projects: [], menu: { release: false, knowledgeDir: null, knowledgeScope: null },
    links: [], prodSignalsFile: null, agentRules: [], problems: [],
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
  assert.deepEqual(asked.problems, [`${path.join(dir, 'elsewhere.yaml')} does not exist`]);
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
    name: 'Alpha', prefixes: ['AL', 'AX'], readOnlyRepos: ['alpha-ref'],
    repos: [
      { match: ['alpha-*'], startBranch: 'staging', why: 'office.dashboard.yaml: Alpha repositories matching alpha-* start from staging' },
      { match: ['alpha-web'], startBranch: 'main', why: 'web ships from main' },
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
  assert.deepEqual(view, { projects: [{ name: 'Alpha', prefixes: ['AL'] }], menu: { release: true, knowledge: true, signals: true }, links: [], problems: [] });
});

const REAL_FILE = path.join(REAL_OFFICE, 'office.dashboard.yaml');
test("this office's own settings file, when it has one, reads without a problem",
  { skip: !fs.existsSync(REAL_FILE) && 'this office has no office.dashboard.yaml' }, () => {
    // CI and a git worktree hold the office alone: a sibling such as the knowledge folder is not there.
    assert.deepEqual(loadOfficeSettings(REAL_OFFICE).problems.filter((p) => !/does not exist/.test(p)), []);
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
