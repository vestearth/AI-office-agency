import fs from 'node:fs';
import path from 'node:path';
import type { QuotaState, QuotaWindowKind, TokenCounts, ToolQuota, UsageTool } from '@shared/usage';
import { USAGE_TOOLS } from '../../../../shared/usage';
import type { UsageRow } from './rows';

export interface FileMark { size: number; mtimeMs: number; offset: number }

const TOTALS_FILE = 'ai-usage-v1.json';
const IDS_FILE = 'ai-usage-ids-v1.txt';
const KINDS: (keyof TokenCounts)[] = ['input', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'output', 'reasoning'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const QUOTA_STATES: QuotaState[] = ['ok', 'not_set_up', 'not_installed', 'unreadable'];
const WINDOW_KINDS: QuotaWindowKind[] = ['five_hour', 'weekly', 'other'];

/** One counted row, kept so it can be taken out again. */
interface Part { tool: UsageTool; day: string; model: string; tokens: TokenCounts }
interface LastRow extends Part { id: string }
/** What one file has put into the totals: its last counted row, and everything it contributed. */
interface Own { last: LastRow | null; parts: Part[] }
interface KeptQuota { at: string; quota: ToolQuota }

type Models = Map<string, TokenCounts>;
type Tools = Map<UsageTool, Models>;

const zero = (): TokenCounts => ({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0 });
const isZero = (t: TokenCounts) => KINDS.every((k) => t[k] === 0);
const copy = (t: TokenCounts): TokenCounts => ({ ...t });

function bump(into: TokenCounts, by: TokenCounts, sign: 1 | -1): void {
  for (const k of KINDS) into[k] = Math.max(0, into[k] + sign * by[k]);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isStrOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isNumOrNull = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v));
const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v);
/** The one test for a mark: setMark stores only what load accepts. */
const isMark = (v: unknown): v is FileMark => isObj(v) && isWhole(v.size) && isWhole(v.offset) && typeof v.mtimeMs === 'number' && Number.isFinite(v.mtimeMs);
const isTool = (v: unknown): v is UsageTool => typeof v === 'string' && (USAGE_TOOLS as readonly string[]).includes(v);

function readTokens(v: unknown): TokenCounts | null {
  if (!isObj(v)) return null;
  const out = zero();
  for (const k of KINDS) {
    const n = v[k];
    if (!isCount(n)) return null;
    out[k] = n;
  }
  return out;
}

function readPart(v: unknown): Part | null {
  if (!isObj(v) || !isTool(v.tool) || !isDay(v.day) || typeof v.model !== 'string') return null;
  const tokens = readTokens(v.tokens);
  return tokens ? { tool: v.tool, day: v.day, model: v.model, tokens } : null;
}

function readQuota(v: unknown): ToolQuota | null {
  if (!isObj(v) || !QUOTA_STATES.includes(v.state as QuotaState) || !isStrOrNull(v.plan) || !isStrOrNull(v.readAt) || !isStrOrNull(v.detail) || !Array.isArray(v.windows)) return null;
  for (const w of v.windows) {
    if (!isObj(w) || !WINDOW_KINDS.includes(w.kind as QuotaWindowKind) || !isNumOrNull(w.minutes) || !isNumOrNull(w.usedPercent) || !isStrOrNull(w.resetsAt) || typeof w.reset !== 'boolean') return null;
  }
  return v as unknown as ToolQuota;
}

export class UsageStore {
  private files = new Map<string, FileMark>();
  private days = new Map<string, Tools>();
  private own = new Map<string, Own>();
  private quota: KeptQuota | null = null;
  private ids = new Set<string>();
  private pendingIds: string[] = [];
  private idsNeedNewline = false;

  constructor(private readonly dir: string, private readonly zone: string, private readonly dayOf: (iso: string) => string | undefined) {}

  load(): void {
    this.reset();
    try {
      if (!this.readTotals()) { this.reset(); this.discardFiles(); return; }
      this.loadIds();
    } catch {
      this.reset();
      this.discardFiles();
    }
  }

  save(): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const target = path.join(this.dir, TOTALS_FILE);
    const tmp = `${target}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.serialize()), { mode: 0o600 });
      fs.renameSync(tmp, target);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to clean */ }
      throw err;
    }
    if (this.pendingIds.length > 0) {
      const text = (this.idsNeedNewline ? '\n' : '') + this.pendingIds.join('\n') + '\n';
      fs.appendFileSync(path.join(this.dir, IDS_FILE), text, { mode: 0o600 });
      this.pendingIds = [];
      this.idsNeedNewline = false;
    }
  }

  mark(file: string): FileMark | undefined {
    const m = this.files.get(file);
    return m ? { ...m } : undefined;
  }

  setMark(file: string, mark: FileMark): void {
    if (!isMark(mark)) return;
    this.files.set(file, { size: mark.size, mtimeMs: mark.mtimeMs, offset: mark.offset });
  }

  add(tool: UsageTool, file: string, row: UsageRow): boolean {
    const day = this.dayOf(row.at);
    if (!isDay(day) || !isTool(tool) || !readTokens(row.tokens) || /[\r\n]/.test(row.id)) return false;
    const key = `${tool}:${row.id}`;
    const own = this.ownOf(file);
    const last = own.last;
    const replacing = last !== null && last.tool === tool && last.id === row.id;
    if (!replacing && this.ids.has(key)) return false;
    if (last && replacing) this.take(own, last);
    const part: Part = { tool, day, model: row.model, tokens: copy(row.tokens) };
    this.put(own, part);
    own.last = { ...part, id: row.id, tokens: copy(part.tokens) };
    if (!replacing) {
      this.ids.add(key);
      this.pendingIds.push(key);
    }
    return true;
  }

  replaceFile(tool: UsageTool, file: string, rows: UsageRow[]): void {
    const own = this.ownOf(file);
    for (const part of own.parts) this.apply(part, -1);
    own.parts = [];
    own.last = null;
    for (const row of rows) {
      const day = this.dayOf(row.at);
      if (isDay(day) && isTool(tool) && readTokens(row.tokens)) this.put(own, { tool, day, model: row.model, tokens: copy(row.tokens) });
    }
  }

  setCodexQuota(at: string, quota: ToolQuota): void {
    const time = Date.parse(at);
    if (Number.isNaN(time) || !readQuota(quota)) return;
    if (this.quota && Date.parse(this.quota.at) > time) return;
    this.quota = { at, quota };
  }

  codexQuota(): ToolQuota | null {
    return this.quota ? this.quota.quota : null;
  }

  today(tool: UsageTool, day: string): TokenCounts {
    const sum = zero();
    const models = this.days.get(day)?.get(tool);
    if (models) for (const t of models.values()) bump(sum, t, 1);
    return sum;
  }

  rows(from: string, to: string): { day: string; tool: UsageTool; model: string; tokens: TokenCounts }[] {
    const out: { day: string; tool: UsageTool; model: string; tokens: TokenCounts }[] = [];
    for (const [day, tools] of this.days) {
      if (day < from || day > to) continue;
      for (const [tool, models] of tools) {
        for (const [model, tokens] of models) out.push({ day, tool, model, tokens: copy(tokens) });
      }
    }
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return out.sort((a, b) => cmp(a.day, b.day) || cmp(a.tool, b.tool) || cmp(a.model, b.model));
  }

  private ownOf(file: string): Own {
    let own = this.own.get(file);
    if (!own) { own = { last: null, parts: [] }; this.own.set(file, own); }
    return own;
  }

  /** Counts a part into the totals and into the file's contribution. */
  private put(own: Own, part: Part): void {
    this.apply(part, 1);
    const same = own.parts.find((p) => p.tool === part.tool && p.day === part.day && p.model === part.model);
    if (same) bump(same.tokens, part.tokens, 1);
    else own.parts.push({ ...part, tokens: copy(part.tokens) });
  }

  /** Takes a part out of the totals and out of the file's contribution. */
  private take(own: Own, part: Part): void {
    this.apply(part, -1);
    const same = own.parts.find((p) => p.tool === part.tool && p.day === part.day && p.model === part.model);
    if (same) {
      bump(same.tokens, part.tokens, -1);
      if (isZero(same.tokens)) own.parts.splice(own.parts.indexOf(same), 1);
    }
  }

  private apply(part: Part, sign: 1 | -1): void {
    let tools = this.days.get(part.day);
    if (!tools) { tools = new Map(); this.days.set(part.day, tools); }
    let models = tools.get(part.tool);
    if (!models) { models = new Map(); tools.set(part.tool, models); }
    let sum = models.get(part.model);
    if (!sum) { sum = zero(); models.set(part.model, sum); }
    bump(sum, part.tokens, sign);
    if (isZero(sum)) models.delete(part.model);
    if (models.size === 0) tools.delete(part.tool);
    if (tools.size === 0) this.days.delete(part.day);
  }

  private reset(): void {
    this.files = new Map();
    this.days = new Map();
    this.own = new Map();
    this.quota = null;
    this.ids = new Set();
    this.pendingIds = [];
    this.idsNeedNewline = false;
  }

  private discardFiles(): void {
    for (const name of [TOTALS_FILE, IDS_FILE]) {
      try { fs.rmSync(path.join(this.dir, name), { force: true }); } catch { /* best effort */ }
    }
  }

  private serialize(): unknown {
    const days: Record<string, unknown> = {};
    for (const [day, tools] of this.days) {
      const t: Record<string, unknown> = {};
      for (const [tool, models] of tools) t[tool] = Object.fromEntries(models);
      days[day] = t;
    }
    return {
      v: 1,
      zone: this.zone,
      files: Object.fromEntries(this.files),
      days,
      own: Object.fromEntries(this.own),
      codexQuota: this.quota,
    };
  }

  /** Parses the totals file into this store; false when it is absent or not trustworthy. */
  private readTotals(): boolean {
    let text: string;
    try { text = fs.readFileSync(path.join(this.dir, TOTALS_FILE), 'utf8'); } catch { return false; }
    let doc: unknown;
    try { doc = JSON.parse(text); } catch { return false; }
    if (!isObj(doc) || doc.v !== 1 || doc.zone !== this.zone) return false;
    if (!isObj(doc.files) || !isObj(doc.days) || !isObj(doc.own)) return false;

    for (const [file, raw] of Object.entries(doc.files)) {
      if (!isMark(raw)) return false;
      this.files.set(file, { size: raw.size, mtimeMs: raw.mtimeMs, offset: raw.offset });
    }
    for (const [day, rawTools] of Object.entries(doc.days)) {
      if (!isDay(day) || !isObj(rawTools)) return false;
      for (const [tool, rawModels] of Object.entries(rawTools)) {
        if (!isTool(tool) || !isObj(rawModels)) return false;
        for (const [model, rawTokens] of Object.entries(rawModels)) {
          const tokens = readTokens(rawTokens);
          if (!tokens) return false;
          this.apply({ tool, day, model, tokens }, 1);
        }
      }
    }
    for (const [file, raw] of Object.entries(doc.own)) {
      if (!isObj(raw) || !Array.isArray(raw.parts)) return false;
      const parts: Part[] = [];
      for (const p of raw.parts) {
        const part = readPart(p);
        if (!part) return false;
        parts.push(part);
      }
      let last: LastRow | null = null;
      if (raw.last !== null) {
        const part = readPart(raw.last);
        if (!part || !isObj(raw.last) || typeof raw.last.id !== 'string' || /[\r\n]/.test(raw.last.id)) return false;
        last = { ...part, id: raw.last.id };
      }
      this.own.set(file, { last, parts });
    }
    if (doc.codexQuota !== null) {
      const kept = doc.codexQuota;
      if (!isObj(kept) || typeof kept.at !== 'string') return false;
      const quota = readQuota(kept.quota);
      if (!quota) return false;
      this.quota = { at: kept.at, quota };
    }
    return true;
  }

  private loadIds(): void {
    let text: string;
    try { text = fs.readFileSync(path.join(this.dir, IDS_FILE), 'utf8'); } catch { return; }
    for (const line of text.split('\n')) if (line !== '') this.ids.add(line);
    this.idsNeedNewline = text !== '' && !text.endsWith('\n');
  }
}
