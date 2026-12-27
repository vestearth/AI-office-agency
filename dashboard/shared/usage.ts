export const USAGE_TOOLS = ['claude', 'codex', 'grok'] as const;
export type UsageTool = typeof USAGE_TOOLS[number];

/** Kinds never overlap: input excludes every cache kind; output includes reasoning; reasoning is shown, never added. */
export interface TokenCounts { input: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number; output: number; reasoning: number }

export type QuotaWindowKind = 'five_hour' | 'weekly' | 'other';
/** reset: resetsAt has passed and no newer reading exists; usedPercent is then null. */
export interface QuotaWindow { kind: QuotaWindowKind; minutes: number | null; usedPercent: number | null; resetsAt: string | null; reset: boolean }

export type QuotaState = 'ok' | 'not_set_up' | 'not_installed' | 'unreadable';
export interface ToolQuota { state: QuotaState; plan: string | null; readAt: string | null; windows: QuotaWindow[]; detail: string | null }

export interface ToolSummary { tool: UsageTool; quota: ToolQuota; today: TokenCounts }
export interface UsageScan { state: 'idle' | 'reading'; filesLeft: number; finishedAt: string | null }
export interface UsageSummaryResponse { generatedAt: string; /** The office time zone, for showing reset times. */ timezone: string; today: string; tools: ToolSummary[]; scan: UsageScan }

export interface UsageDayRow { day: string; tool: UsageTool; model: string; tokens: TokenCounts; costUsd: number | null }
export interface UsageDaysResponse extends UsageSummaryResponse { days: 7 | 30 | 90; from: string; rows: UsageDayRow[]; unpricedModels: string[] }

/** Dollars per million tokens. */
export interface ModelPrice { input?: number; cacheRead?: number; cacheWrite?: number; cacheWrite1h?: number; output?: number }

export const ZERO_TOKENS: TokenCounts = Object.freeze({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0 });
