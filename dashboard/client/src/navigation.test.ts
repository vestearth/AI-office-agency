import { describe, expect, it, vi } from 'vitest';
import { defaultPanel, parseAttentionKind, parseUrlState, writeUrlState } from './navigation';
import { DASHBOARD_SECTIONS } from './views/types';

describe('parseUrlState', () => {
  it('restores every current top-level section', () => {
    for (const { id } of DASHBOARD_SECTIONS) {
      expect(parseUrlState(`?tab=${id}`)).toEqual({ tab: id, run: null, panel: defaultPanel(id) });
    }
  });

  it('no longer restores the retired intake tab', () => {
    // The Intake Board was removed on 2026-08-13 (6a1abde3); an old ?tab=intake
    // link falls back to the default section instead of a tab that no longer exists.
    expect(parseUrlState('?tab=intake')).toEqual({ tab: 'home', run: null, panel: null });
  });

  it('preserves old Action and Reports links through consolidated panels', () => {
    expect(parseUrlState('?tab=review&run=TASK-EAR-155')).toEqual({
      tab: 'command',
      run: 'TASK-EAR-155',
      panel: 'attention',
    });
    expect(parseUrlState('?tab=reports')).toEqual({ tab: 'analytics', run: null, panel: 'readiness' });
  });

  it('rejects unknown sections and invalid panel combinations', () => {
    expect(parseUrlState('?tab=unknown&view=attention')).toEqual({ tab: 'home', run: null, panel: null });
    expect(parseUrlState('?tab=monitor&view=attention')).toEqual({ tab: 'monitor', run: null, panel: null });
  });
});

describe('Command defaults to the Attention panel', () => {
  it('opens Attention when a Command link names no view', () => {
    expect(parseUrlState('?tab=command')).toEqual({ tab: 'command', run: null, panel: 'attention' });
    expect(parseUrlState('?tab=command&view=bogus')).toEqual({ tab: 'command', run: null, panel: 'attention' });
  });

  it('still opens the task modal for an older ?tab=command&run= link with no view', () => {
    expect(parseUrlState('?tab=command&run=TASK-EAR-1')).toEqual({ tab: 'command', run: 'TASK-EAR-1', panel: 'operations' });
    expect(parseUrlState('?tab=command&run=TASK-EAR-1&view=attention')).toEqual({ tab: 'command', run: 'TASK-EAR-1', panel: 'attention' });
  });

  it('opens the 3D Office at view=office, and an older view=office-new link opens the same page', () => {
    expect(parseUrlState('?tab=command&view=office')).toEqual({ tab: 'command', run: null, panel: 'office' });
    expect(parseUrlState('?tab=command&view=office-new')).toEqual({ tab: 'command', run: null, panel: 'office' });
    expect(parseUrlState('?tab=monitor&view=office-new')).toEqual({ tab: 'monitor', run: null, panel: null });
  });

  it('keeps the Operations map reachable as an explicit view', () => {
    expect(parseUrlState('?tab=command&view=operations')).toEqual({ tab: 'command', run: null, panel: 'operations' });
  });

  it('opens 3D Office as its own Command view and leaves Operations on the map', () => {
    expect(parseUrlState('?tab=command&view=office')).toEqual({ tab: 'command', run: null, panel: 'office' });
    expect(parseUrlState('?tab=command&view=office&run=TASK-EAR-1')).toEqual({
      tab: 'command', run: 'TASK-EAR-1', panel: 'office',
    });
    expect(parseUrlState('?tab=command&view=operations')).toEqual({ tab: 'command', run: null, panel: 'operations' });
    expect(parseUrlState('?tab=monitor&view=office')).toEqual({ tab: 'monitor', run: null, panel: null });
    expect(parseAttentionKind('?tab=command&view=office&kind=stale_work')).toBeNull();
  });

  it('gives only Command a default panel', () => {
    expect(defaultPanel('command')).toBe('attention');
    expect(defaultPanel('monitor')).toBeNull();
    expect(defaultPanel('analytics')).toBeNull();
  });
});

describe('Attention filter in the URL', () => {
  it('reads kind only on the Attention panel', () => {
    expect(parseAttentionKind('?tab=command&view=attention&kind=stale_work')).toBe('stale_work');
    expect(parseAttentionKind('?tab=command&kind=stale_work')).toBe('stale_work');
    expect(parseAttentionKind('?tab=command&view=operations&kind=stale_work')).toBeNull();
    expect(parseAttentionKind('?tab=monitor&kind=stale_work')).toBeNull();
    expect(parseAttentionKind('?tab=command&view=attention')).toBeNull();
  });
});

describe('external links', () => {
  it('never become a restorable ?tab= section', () => {
    expect(parseUrlState('?tab=reliability').tab).toBe('home');
  });
});

describe('Knowledge views in the URL', () => {
  it('restores decisions and audits, falls back to findings for anything else', () => {
    expect(parseUrlState('?tab=knowledge&view=decisions')).toEqual({ tab: 'knowledge', run: null, panel: 'decisions' });
    expect(parseUrlState('?tab=knowledge&view=audits')).toEqual({ tab: 'knowledge', run: null, panel: 'audits' });
    expect(parseUrlState('?tab=knowledge&view=readiness').panel).toBeNull();
    expect(parseUrlState('?tab=analytics&view=decisions').panel).toBeNull();
  });
});

describe('Insights in the URL', () => {
  it('accepts ?tab=insights, the name the tab shows, as the analytics section with its views', () => {
    // 2026-10-17: a typed ?tab=insights fell back to Command, since the section key is analytics.
    expect(parseUrlState('?tab=insights')).toEqual({ tab: 'analytics', run: null, panel: null });
    expect(parseUrlState('?tab=insights&view=readiness')).toEqual({ tab: 'analytics', run: null, panel: 'readiness' });
  });
});

describe('the home page is the start page', () => {
  it('a URL with no tab opens the home page', () => {
    expect(parseUrlState('')).toEqual({ tab: 'home', run: null, panel: null });
    expect(parseUrlState('?run=TASK-AL-1')).toEqual({ tab: 'home', run: 'TASK-AL-1', panel: null });
  });

  it('an unknown tab opens the home page', () => {
    expect(parseUrlState('?tab=nope&view=operations')).toEqual({ tab: 'home', run: null, panel: null });
  });

  it('every old link still opens its old page', () => {
    expect(parseUrlState('?tab=command')).toEqual({ tab: 'command', run: null, panel: 'attention' });
    expect(parseUrlState('?tab=command&panel=operations')).toEqual({ tab: 'command', run: null, panel: 'attention' });
    expect(parseUrlState('?tab=command&view=operations')).toEqual({ tab: 'command', run: null, panel: 'operations' });
    expect(parseUrlState('?tab=monitor&run=TASK-AL-1')).toEqual({ tab: 'monitor', run: 'TASK-AL-1', panel: null });
    expect(parseUrlState('?tab=analytics')).toEqual({ tab: 'analytics', run: null, panel: null });
    expect(parseUrlState('?tab=knowledge')).toEqual({ tab: 'knowledge', run: null, panel: null });
    expect(parseUrlState('?tab=review')).toEqual({ tab: 'command', run: null, panel: 'attention' });
    expect(parseUrlState('?tab=reports')).toEqual({ tab: 'analytics', run: null, panel: 'readiness' });
  });

  it('the home page writes a URL with no tab', () => {
    const fake = { location: { pathname: '/', search: '?tab=monitor&run=TASK-AL-1&view=x', hash: '' }, history: {
      replaceState: (_s: unknown, _t: string, url: string) => { fake.location.search = url.includes('?') ? url.slice(url.indexOf('?')) : ''; },
    } };
    vi.stubGlobal('window', fake);
    try {
      writeUrlState('home', null, null);
      expect(fake.location.search).toBe('');
      writeUrlState('monitor', 'TASK-AL-1', null);
      expect(fake.location.search).toBe('?tab=monitor&run=TASK-AL-1');
      writeUrlState('home', null, null);
      expect(fake.location.search).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the AI usage page in the URL', () => {
  it('?tab=usage opens the usage page', () => {
    expect(parseUrlState('?tab=usage')).toEqual({ tab: 'usage', run: null, panel: null });
    expect(parseUrlState('?tab=usage&view=operations').panel).toBeNull();
    expect(defaultPanel('usage')).toBeNull();
  });
});
