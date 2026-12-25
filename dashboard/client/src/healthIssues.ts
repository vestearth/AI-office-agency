export interface HealthIssueInput {
  healthError: string | null;
  runsError: string | null;
  /** The last /api/office request failed. */
  officeFailed: boolean;
  /** Problems in the office settings file, from /api/health. */
  settingsProblems: string[] | undefined;
  dependencyIssue: string | null;
}

/** What the header says is wrong, worst first: it renders only the first one and keeps the rest in its tooltip. */
export function healthIssues({ healthError, runsError, officeFailed, settingsProblems = [], dependencyIssue }: HealthIssueInput): string[] {
  const more = settingsProblems.length > 1 ? ` (+${settingsProblems.length - 1} more)` : '';
  return [
    healthError ? `Health: ${healthError}` : null,
    runsError ? `Runs: ${runsError}` : null,
    officeFailed ? 'Office settings: could not be loaded' : null,
    settingsProblems.length ? `Settings: ${settingsProblems[0]}${more}` : null,
    dependencyIssue,
  ].filter((issue): issue is string => Boolean(issue));
}
