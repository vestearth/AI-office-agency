import fs from 'node:fs';
import path from 'node:path';
import type { ModelPrice, QuotaState, ToolQuota, UsageDayRow, UsageDaysResponse, UsageScan, UsageSummaryResponse, UsageTool } from '@shared/usage';
import { addDays } from '../officeTime';
import { readNewLinesStrict, type NewLines } from './lines';
import { costUsd } from './prices';
import { claudeQuota, codexQuotaLine, grokQuota, settle } from './quota';
import { claudeRow, codexRow, grokRows } from './rows';
import type { UsageStore } from './store';

/** Every file access of the service. Tests wrap it; nothing else in this file touches the disk. */
export interface UsageFiles {
  lstat(file: string): Promise<fs.Stats>;
  readdir(dir: string): Promise<fs.Dirent[]>;
  readText(file: string): Promise<string>;
  /** Rejects when the file cannot be read: "nothing new" would mark it as done. */
  readLines(file: string, from: number): Promise<NewLines>;
}

export interface UsageDeps {
  /** The folder that holds .claude, .codex and .grok. */
  home: string;
  store: UsageStore;
  tools: UsageTool[];
  prices: Record<string, ModelPrice>;
  /** The office time zone; the answers carry it. */
  zone: string;
  now: () => Date;
  /** The office day, YYYY-MM-DD. */
  today: () => string;
  runGrok: () => Promise<{ ok: boolean; text: string }>;
  grokInstalled: () => boolean;
  files?: UsageFiles;
}

const REFRESH_MS = 60_000;
const GROK_MS = 5 * 60_000;
const SAVE_EVERY = 50;
const CLAUDE_LEVELS = 4;
const CODEX_LEVELS = 6;
const MAX_GROK_BYTES = 16 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 64 * 1024;

export const REAL_FILES: UsageFiles = {
  lstat: (file) => fs.promises.lstat(file),
  readdir: (dir) => fs.promises.readdir(dir, { withFileTypes: true }),
  readText: (file) => fs.promises.readFile(file, 'utf8'),
  readLines: (file, from) => readNewLinesStrict(file, from),
};

interface Pending { tool: UsageTool; file: string; size: number; mtimeMs: number }

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const isMissing = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException | null)?.code ?? '');
const noReading = (state: QuotaState): ToolQuota => ({ state, plan: null, readAt: null, windows: [], detail: null });
const settled = (quota: ToolQuota, now: Date): ToolQuota => ({ ...quota, windows: quota.windows.map((w) => settle(w, now)) });
const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** One log line; callers pass a path and a reason, never text from inside a file. */
function warn(what: string, reason: string): void {
  console.warn(`[usage] ${what}: ${reason}`.replace(/[\r\n]+/g, ' '));
}

/** True while less than `ms` has passed since `then`; a clock that went back counts as passed. */
function within(then: Date | null, now: Date, ms: number): boolean {
  if (!then) return false;
  const age = now.getTime() - then.getTime();
  return age >= 0 && age < ms;
}

export class UsageService {
  private readonly files: UsageFiles;
  private round: Promise<void> | null = null;
  private filesLeft = 0;
  private finishedAt: Date | null = null;
  /** The folders found to be links in this round, so each is named once. */
  private links = new Set<string>();
  private grokKept: { at: Date; quota: ToolQuota } | null = null;
  private grokRun: Promise<ToolQuota> | null = null;

  constructor(private readonly deps: UsageDeps) {
    this.files = deps.files ?? REAL_FILES;
  }

  /** Starts a background read unless one is running or the last one finished under a minute ago. */
  refresh(): void {
    if (this.round || within(this.finishedAt, this.deps.now(), REFRESH_MS)) return;
    this.round = this.readAll()
      .then(() => { this.finishedAt = this.deps.now(); })
      .catch((err) => warn('read stopped', messageOf(err)))
      .finally(() => { this.round = null; this.filesLeft = 0; });
  }

  async idle(): Promise<void> {
    while (this.round) await this.round;
  }

  async summary(): Promise<UsageSummaryResponse> {
    return this.answer(await this.quotas());
  }

  /** Everything that comes from the store, and the scan state, read in one go with no pause between. */
  private answer(quotas: (() => ToolQuota)[]): UsageSummaryResponse {
    const today = this.deps.today();
    return {
      generatedAt: this.deps.now().toISOString(),
      timezone: this.deps.zone,
      today,
      tools: this.deps.tools.map((tool, i) => ({ tool, quota: quotas[i](), today: this.deps.store.today(tool, today) })),
      scan: this.scan(),
    };
  }

  async days(n: 7 | 30 | 90): Promise<UsageDaysResponse> {
    const quotas = await this.quotas();
    const summary = this.answer(quotas);
    const from = addDays(summary.today, 1 - n);
    const rows: UsageDayRow[] = this.deps.store.rows(from, summary.today)
      .filter((row) => this.deps.tools.includes(row.tool))
      .map((row) => ({ ...row, costUsd: costUsd(row.tokens, this.deps.prices[row.model]) }));
    const unpricedModels = [...new Set(rows.filter((row) => row.costUsd === null).map((row) => row.model))].sort();
    return { ...summary, days: n, from, rows, unpricedModels };
  }

  private scan(): UsageScan {
    return { state: this.round ? 'reading' : 'idle', filesLeft: this.filesLeft, finishedAt: this.finishedAt?.toISOString() ?? null };
  }

  // Reading

  private async readAll(): Promise<void> {
    this.links.clear();
    const pending = await this.changedFiles();
    this.filesLeft = pending.length;
    let saveFailed = false;
    const save = () => {
      try { this.deps.store.save(); } catch (err) {
        if (!saveFailed) warn('totals not saved', messageOf(err));
        saveFailed = true;
      }
    };
    let done = 0;
    for (const item of pending) {
      try {
        if (item.tool === 'grok') await this.readGrok(item);
        else await this.readLog(item);
      } catch (err) {
        warn(item.file, messageOf(err));
      }
      this.filesLeft--;
      if (++done % SAVE_EVERY === 0) save();
    }
    save();
  }

  /** The files whose size or time differs from what was last read; the others are never opened. */
  private async changedFiles(): Promise<Pending[]> {
    const pending: Pending[] = [];
    for (const tool of this.deps.tools) {
      for (const file of await this.find(tool)) {
        let stat: fs.Stats | null;
        try { stat = await this.files.lstat(file); } catch (err) {
          // A Grok session folder without a usage file is normal.
          if (tool !== 'grok' || !isMissing(err)) warn(file, messageOf(err));
          continue;
        }
        if (!stat.isFile()) continue;
        const mark = this.deps.store.mark(file);
        if (mark && mark.size === stat.size && mark.mtimeMs === stat.mtimeMs) continue;
        pending.push({ tool, file, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
    return pending;
  }

  /** Reads on from the mark. Rows go in before the mark that covers them, with no pause between. */
  private async readLog({ tool, file, size, mtimeMs }: Pending): Promise<void> {
    const { store } = this.deps;
    const mark = store.mark(file);
    let from = mark && mark.offset <= size ? mark.offset : 0;
    for (let more = true; more;) {
      let got: NewLines;
      try { got = await this.files.readLines(file, from); } catch (err) {
        // Only the part up to `from` is done: a mark with the full size would hide the rest for good.
        store.setMark(file, { size: from, mtimeMs, offset: from });
        throw err;
      }
      for (const line of got.lines) {
        // The error's message may quote the line, so only its kind is logged.
        try { this.takeLine(tool, file, line); } catch (err) { warn(file, `skipped a line (${err instanceof Error ? err.name : 'error'})`); }
      }
      store.setMark(file, { size, mtimeMs, offset: got.next });
      from = got.next;
      more = got.more;
      await nextTick();
    }
  }

  private takeLine(tool: UsageTool, file: string, line: string): void {
    const { store } = this.deps;
    const row = tool === 'claude' ? claudeRow(line) : codexRow(line);
    if (row) store.add(tool, file, row);
    if (tool !== 'codex') return;
    const reading = codexQuotaLine(line);
    if (reading) store.setCodexQuota(reading.at, reading.quota);
  }

  private async readGrok({ tool, file, size, mtimeMs }: Pending): Promise<void> {
    if (size > MAX_GROK_BYTES) throw new Error('file is too large');
    const text = await this.files.readText(file);
    let doc: unknown;
    // The parser's own message quotes the text, so it is not passed on.
    try { doc = JSON.parse(text); } catch { throw new Error('not valid JSON'); }
    this.deps.store.replaceFile(tool, file, grokRows(doc));
    this.deps.store.setMark(file, { size, mtimeMs, offset: size });
    await nextTick();
  }

  // Finding files

  private async find(tool: UsageTool): Promise<string[]> {
    if (tool === 'claude') return this.logsUnder(['.claude', 'projects'], CLAUDE_LEVELS);
    if (tool === 'codex') {
      return [
        ...await this.logsUnder(['.codex', 'sessions'], CODEX_LEVELS),
        ...await this.logsUnder(['.codex', 'archived_sessions'], CODEX_LEVELS),
      ];
    }
    const root = await this.folder(['.grok', 'agent-host', 'sessions']);
    if (!root) return [];
    return (await this.list(root)).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name, 'usage.json'));
  }

  private async logsUnder(parts: string[], levels: number): Promise<string[]> {
    const root = await this.folder(parts);
    const found: string[] = [];
    const walk = async (dir: string, left: number): Promise<void> => {
      for (const entry of await this.list(dir)) {
        // Entry types describe the link itself, so a symbolic link is neither a file nor a folder here.
        if (entry.isFile() && entry.name.endsWith('.jsonl')) found.push(path.join(dir, entry.name));
        else if (entry.isDirectory() && left > 1) await walk(path.join(dir, entry.name), left - 1);
      }
    };
    if (root) await walk(root, levels);
    return found;
  }

  /** The folder below home, or null when it is absent or any part of it is not a real folder. */
  private async folder(parts: string[]): Promise<string | null> {
    let dir = this.deps.home;
    for (const part of parts) {
      dir = path.join(dir, part);
      try {
        const stat = await this.files.lstat(dir);
        if (stat.isSymbolicLink() && !this.links.has(dir)) {
          this.links.add(dir);
          warn(dir, 'is a symbolic link, so nothing below it is read');
        }
        if (!stat.isDirectory()) return null;
      } catch (err) {
        if (!isMissing(err)) warn(dir, messageOf(err));
        return null;
      }
    }
    return dir;
  }

  private async list(dir: string): Promise<fs.Dirent[]> {
    try { return await this.files.readdir(dir); } catch (err) {
      warn(dir, messageOf(err));
      return [];
    }
  }

  // Quota

  /**
   * Starts a read when one is due and waits for all that takes time. Each quota is a function, called when
   * the answer is put together, so the Codex reading is as new as the totals and the scan state beside it.
   */
  private quotas(): Promise<(() => ToolQuota)[]> {
    this.refresh();
    return Promise.all(this.deps.tools.map(async (tool) => {
      if (tool === 'codex') return this.codexNow();
      const quota = await (tool === 'claude' ? this.claudeNow() : this.grokNow());
      return () => quota;
    }));
  }

  private async exists(name: string): Promise<boolean> {
    return this.files.lstat(path.join(this.deps.home, name)).then(() => true, (err) => !isMissing(err));
  }

  private async claudeNow(): Promise<ToolQuota> {
    if (!await this.exists('.claude')) return noReading('not_installed');
    return claudeQuota(await this.snapshot(), this.deps.now());
  }

  /** The parsed snapshot, undefined when there is none, null when it is there but cannot be used. */
  private async snapshot(): Promise<unknown> {
    const dir = path.join(this.deps.home, '.claude');
    const file = path.join(dir, 'usage-snapshot.json');
    try {
      if (!(await this.files.lstat(dir)).isDirectory()) return null;
      const stat = await this.files.lstat(file);
      if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) return null;
      return JSON.parse(await this.files.readText(file));
    } catch (err) {
      return isMissing(err) ? undefined : null;
    }
  }

  private async codexNow(): Promise<() => ToolQuota> {
    if (!await this.exists('.codex')) return () => noReading('not_installed');
    return () => {
      const quota = this.deps.store.codexQuota();
      return quota ? settled(quota, this.deps.now()) : noReading('not_set_up');
    };
  }

  private async grokNow(): Promise<ToolQuota> {
    if (!this.deps.grokInstalled()) return noReading('not_installed');
    if (this.grokKept && within(this.grokKept.at, this.deps.now(), GROK_MS)) return settled(this.grokKept.quota, this.deps.now());
    this.grokRun ??= this.askGrok().finally(() => { this.grokRun = null; });
    return settled(await this.grokRun, this.deps.now());
  }

  private async askGrok(): Promise<ToolQuota> {
    let result: { ok: boolean; text: string };
    try { result = await this.deps.runGrok(); } catch (err) { result = { ok: false, text: messageOf(err) }; }
    const at = this.deps.now();
    this.grokKept = { at, quota: grokQuota(result, at) };
    return this.grokKept.quota;
  }
}
