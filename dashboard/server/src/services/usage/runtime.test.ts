import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grokOnPath, runGrokUsage } from './runtime';

function tempDir(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-runtime-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('grokOnPath finds an executable named grok without running it', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'grok');
  fs.writeFileSync(file, '#!/bin/sh\nexit 1\n');
  fs.chmodSync(file, 0o755);
  assert.equal(grokOnPath(['/nonexistent-folder', '', dir].join(path.delimiter)), true);
});

test('grokOnPath ignores a missing, non-executable or empty PATH', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'grok');
  fs.writeFileSync(file, 'x');
  fs.chmodSync(file, 0o644);
  assert.equal(grokOnPath(dir), false);
  assert.equal(grokOnPath(path.join(dir, 'nope')), false);
  assert.equal(grokOnPath(''), false);
});

function fakeGrok(dir: string, script: string): void {
  const file = path.join(dir, 'grok');
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`);
  fs.chmodSync(file, 0o755);
}

const posix = { skip: process.platform === 'win32' };

test('runGrokUsage answers stdout then stderr of a zero exit, run with the single argument usage', posix, async (t) => {
  const dir = tempDir(t);
  const home = tempDir(t);
  fakeGrok(dir, 'echo "args:$#:$1"; echo "cwd:$(pwd -P)"; echo "warn" >&2; exit 0');
  const result = await runGrokUsage(home, dir);
  assert.equal(result.ok, true);
  assert.equal(result.text, `args:1:usage\ncwd:${fs.realpathSync(home)}\nwarn\n`);
});

test('runGrokUsage keeps the text of a non-zero exit and says it was not ok', posix, async (t) => {
  const dir = tempDir(t);
  fakeGrok(dir, 'echo "partial"; echo "boom" >&2; exit 3');
  const result = await runGrokUsage(os.tmpdir(), dir);
  assert.deepEqual(result, { ok: false, text: 'partial\nboom\n' });
});

test('runGrokUsage without a grok on PATH answers not ok and does not throw', posix, async (t) => {
  const result = await runGrokUsage(os.tmpdir(), tempDir(t));
  assert.equal(result.ok, false);
});

test('runGrokUsage ends a grok that ignores the polite signal', posix, async (t) => {
  const dir = tempDir(t);
  // Ends by itself after five seconds, so a failure of this test leaves nothing running.
  fakeGrok(dir, "trap '' TERM; i=0; while [ $i -lt 5 ]; do /bin/sleep 1; i=$((i+1)); done");
  const started = Date.now();
  const result = await runGrokUsage(os.tmpdir(), dir, 500);
  assert.equal(result.ok, false);
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
});
