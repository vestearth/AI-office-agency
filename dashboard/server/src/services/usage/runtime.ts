import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ModelPrice, UsageTool } from '@shared/usage';
import { UsageService } from './service';
import { UsageStore } from './store';

const GROK_TIMEOUT_MS = 10_000;
const GROK_MAX_BUFFER = 64 * 1024;

/** The only command this feature runs: `grok usage`, no shell, no other arguments, never in the repository. */
/** `pathVar` replaces PATH for the child; only tests pass it and `timeoutMs`, production keeps the process environment. */
export function runGrokUsage(home: string, pathVar?: string, timeoutMs = GROK_TIMEOUT_MS): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    const child = execFile('grok', ['usage'], { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: GROK_MAX_BUFFER, cwd: home, ...(pathVar === undefined ? {} : { env: { ...process.env, PATH: pathVar } }) }, (error, stdout, stderr) => {
      resolve({ ok: !error, text: `${stdout}${stderr}` });
    });
    child.stdin?.end();
  });
}

/** True when a file named `grok` that can be executed sits in a folder of PATH; nothing is run. */
export function grokOnPath(pathVar: string | undefined = process.env.PATH): boolean {
  for (const dir of (pathVar ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, 'grok');
    try {
      if (!fs.statSync(file).isFile()) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch { /* not here */ }
  }
  return false;
}

export interface UsageRuntimeOptions {
  home: string;
  cacheDir: string;
  zone: string;
  dayOf: (iso: string) => string | undefined;
  tools: UsageTool[];
  prices: Record<string, ModelPrice>;
  today: () => string;
}

/** Builds the store and the service the routes use; index.ts calls this once, on the first request. */
export function createUsageService(options: UsageRuntimeOptions): UsageService {
  const store = new UsageStore(options.cacheDir, options.zone, options.dayOf);
  store.load();
  return new UsageService({
    home: options.home,
    store,
    tools: options.tools,
    prices: options.prices,
    zone: options.zone,
    now: () => new Date(),
    today: options.today,
    runGrok: () => runGrokUsage(options.home),
    grokInstalled: () => grokOnPath(),
  });
}
