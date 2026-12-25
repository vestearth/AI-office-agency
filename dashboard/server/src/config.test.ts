import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import type { DashboardConfig } from './config';

/** config.ts reads the environment once, when it is loaded: load it again for each office root. */
function configFor(officeRoot: string): DashboardConfig {
  const before = process.env.AI_OFFICE_ROOT;
  process.env.AI_OFFICE_ROOT = officeRoot;
  delete require.cache[require.resolve('./config')];
  try { return (require('./config') as { config: DashboardConfig }).config; }
  finally {
    if (before === undefined) delete process.env.AI_OFFICE_ROOT;
    else process.env.AI_OFFICE_ROOT = before;
  }
}

test('two offices on one machine never share the production-signals cache; one office keeps its own', () => {
  const alpha = configFor('/offices/alpha').signalsCacheDir;
  assert.notEqual(alpha, configFor('/offices/beta').signalsCacheDir);
  assert.equal(alpha, configFor('/offices/alpha').signalsCacheDir);
  assert.match(path.basename(alpha), /^signals-[0-9a-f]{12}$/);
});
