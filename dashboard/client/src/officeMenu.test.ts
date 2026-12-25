import { describe, expect, it } from 'vitest';
import { NO_OFFICE, allowedState, insightsOptions, visibleSections } from './officeMenu';
import { parseUrlState } from './navigation';

const on = { release: true, knowledge: true, signals: true };
const off = NO_OFFICE.menu;

describe('office menu', () => {
  it('shows every section when the office has them, and drops Knowledge when it has no knowledge folder or has not answered yet', () => {
    expect(visibleSections(on).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics', 'knowledge']);
    expect(visibleSections(off).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics']);
    expect(visibleSections(null).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics']);
  });

  it('offers Readiness under Insights only when the office has a release page', () => {
    expect(insightsOptions(on)).toEqual([{ id: null, label: 'Flow' }, { id: 'readiness', label: 'Readiness' }]);
    expect(insightsOptions(off)).toEqual([{ id: null, label: 'Flow' }]);
    expect(insightsOptions(null)).toEqual([{ id: null, label: 'Flow' }]);
  });

  it('a link to a page the office does not have opens the default page instead', () => {
    expect(allowedState({ tab: 'knowledge', run: null, panel: 'audits' }, off)).toEqual({ tab: null, run: null, panel: null });
    expect(allowedState({ tab: 'analytics', run: null, panel: 'readiness' }, off)).toEqual({ tab: 'analytics', run: null, panel: null });
    expect(allowedState(parseUrlState('?tab=reports'), off)).toEqual({ tab: 'analytics', run: null, panel: null });
    expect(allowedState({ tab: 'knowledge', run: null, panel: 'audits' }, on)).toEqual({ tab: 'knowledge', run: null, panel: 'audits' });
    expect(allowedState({ tab: 'monitor', run: 'TASK-AL-1', panel: null }, off)).toEqual({ tab: 'monitor', run: 'TASK-AL-1', panel: null });
  });

  it('leaves the state alone until the office has answered, so a link to Knowledge or Readiness survives the first render', () => {
    expect(allowedState({ tab: 'knowledge', run: null, panel: 'audits' }, null)).toEqual({ tab: 'knowledge', run: null, panel: 'audits' });
    expect(allowedState(parseUrlState('?tab=reports'), null)).toEqual({ tab: 'analytics', run: null, panel: 'readiness' });
  });
});
