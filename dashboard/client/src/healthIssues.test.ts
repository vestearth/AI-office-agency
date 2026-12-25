import { describe, expect, it } from 'vitest';
import { healthIssues } from './healthIssues';

const none = { healthError: null, runsError: null, officeFailed: false, settingsProblems: [], dependencyIssue: null };

describe('header issues', () => {
  it('is empty when nothing is wrong', () => {
    expect(healthIssues(none)).toEqual([]);
    expect(healthIssues({ ...none, settingsProblems: undefined })).toEqual([]);
  });

  it('puts settings before the dependency line, and what could not be loaded before both', () => {
    expect(healthIssues({
      healthError: 'down', runsError: 'no index', officeFailed: true,
      settingsProblems: ['agent_rules: must not be blank (ignored)'], dependencyIssue: 'SocratiCode unavailable',
    })).toEqual([
      'Health: down',
      'Runs: no index',
      'Office settings: could not be loaded',
      'Settings: agent_rules: must not be blank (ignored)',
      'SocratiCode unavailable',
    ]);
  });

  it('shows the first settings problem and counts the others', () => {
    expect(healthIssues({ ...none, settingsProblems: ['one'] })).toEqual(['Settings: one']);
    expect(healthIssues({ ...none, settingsProblems: ['one', 'two', 'three'] })).toEqual(['Settings: one (+2 more)']);
  });
});
