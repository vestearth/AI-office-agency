import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readNewLines, readNewLinesStrict } from './lines';

function tmpFile(content: string | Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-lines-'));
  const file = path.join(dir, 'log.jsonl');
  fs.writeFileSync(file, content);
  return file;
}

test('returns only complete lines and the offset after them', async () => {
  const file = tmpFile('one\ntwo\nthr');
  const r = await readNewLines(file, 0);
  assert.deepEqual(r, { lines: ['one', 'two'], next: 8, more: false });
});

test('a half-written last line is returned once it is finished', async () => {
  const file = tmpFile('a\nb');
  const first = await readNewLines(file, 0);
  assert.deepEqual(first, { lines: ['a'], next: 2, more: false });
  fs.appendFileSync(file, '\n');
  const second = await readNewLines(file, first.next);
  assert.deepEqual(second, { lines: ['b'], next: 4, more: false });
});

test('a line longer than the chunk is still read', async () => {
  const long = 'x'.repeat(100);
  const file = tmpFile(`${long}\nshort\n`);
  const first = await readNewLines(file, 0, 16);
  assert.deepEqual(first, { lines: [long, 'short'], next: 107, more: false });
  const lone = tmpFile(`${long}\n${long}\n`);
  const one = await readNewLines(lone, 0, 16);
  assert.deepEqual(one, { lines: [long], next: 101, more: true });
});

test('multi-byte text split across a chunk edge is not corrupted', async () => {
  const text = 'สวัสดีชาวโลกทุกคน';
  const file = tmpFile(`${text}\n${text}\n`);
  for (const chunk of [1, 2, 3, 5, 7, 16]) {
    let from = 0;
    const got: string[] = [];
    for (let i = 0; i < 100; i++) {
      const r = await readNewLines(file, from, chunk);
      got.push(...r.lines);
      from = r.next;
      if (!r.more) break;
    }
    assert.deepEqual(got, [text, text], `chunk ${chunk}`);
  }
});

test('an offset past the end returns nothing', async () => {
  const file = tmpFile('a\n');
  assert.deepEqual(await readNewLines(file, 2), { lines: [], next: 2, more: false });
  assert.deepEqual(await readNewLines(file, 50), { lines: [], next: 50, more: false });
});

test('a missing file returns nothing', async () => {
  const file = path.join(os.tmpdir(), 'usage-lines-missing', 'nope.jsonl');
  assert.deepEqual(await readNewLines(file, 7), { lines: [], next: 7, more: false });
});

test('the strict reader answers the same and rejects when the file cannot be read', async (t) => {
  const file = tmpFile('one\ntwo\nthr');
  assert.deepEqual(await readNewLinesStrict(file, 0), { lines: ['one', 'two'], next: 8, more: false });
  assert.deepEqual(await readNewLinesStrict(file, 8), { lines: [], next: 8, more: false });
  await assert.rejects(readNewLinesStrict(path.join(os.tmpdir(), 'usage-lines-missing', 'nope.jsonl'), 7), { code: 'ENOENT' });
  // Opens, but every read fails.
  await assert.rejects(readNewLinesStrict(path.dirname(file), 0), { code: 'EISDIR' });
});
