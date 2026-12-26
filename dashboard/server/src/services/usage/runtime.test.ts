import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grokOnPath } from './runtime';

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
