import type { ModelPrice, UsageTool } from './usage';

export interface RepoRule {
  match: string[]; startBranch: string; why: string;
  /** Branches a change in this group passes through; the last is the destination. null when the group does not set them. */
  releaseBranches: string[] | null }
export interface ProjectSettings { name: string; prefixes: string[]; repos: RepoRule[]; readOnlyRepos: string[];
  /** Branches a change passes through, in order; the last is the destination. Empty when not set. */
  releaseBranches: string[] }
export interface OfficeLink { id: string; label: string; href: string; title?: string }
export interface AiUsageSettings { tools: UsageTool[]; share: boolean; prices: Record<string, ModelPrice> }
export interface OfficeSettings {
  /** Absolute path of the settings file that was found; null when there is none. */
  source: string | null;
  /** The office's display name; 'AI Dev Office' when not set. */
  name: string;
  /** The office time zone named by the settings file; null when not set. OFFICE_TZ still outranks it. */
  timezone: string | null;
  projects: ProjectSettings[];
  menu: { release: boolean; knowledgeDir: string | null; knowledgeScope: string | null };
  links: OfficeLink[];
  /** The ai_usage section; null when the file has none. */
  aiUsage: AiUsageSettings | null;
  prodSignalsFile: string | null;
  agentRules: string[];
  problems: string[];
  /** The problems that may have dropped a rule this office declared; a subset of problems. */
  ruleProblems: string[];
}
export interface OfficeSettingsView {
  name: string;
  projects: { name: string; prefixes: string[] }[];
  menu: { release: boolean; knowledge: boolean; signals: boolean; usage: boolean };
  links: OfficeLink[];
  problems: string[];
}
