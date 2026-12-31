import { describe, expect, it } from 'vitest';
import { NO_OFFICE, activeMenuId, allowedState, frameMenu, insightsOptions, visibleSections, type MenuEntry } from './officeMenu';
import { MENU_LABEL } from './home/homeText';
import type { OfficeSettingsView } from '../../shared/officeSettings';
import { parseUrlState } from './navigation';

const on = { release: true, knowledge: true, signals: true, usage: false };
const off = NO_OFFICE.menu;

describe('office menu', () => {
  it('shows every section when the office has them, and drops Knowledge when it has no knowledge folder or has not answered yet', () => {
    expect(visibleSections(on).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics', 'knowledge']);
    expect(visibleSections(off).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics']);
    expect(visibleSections(null).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics']);
  });

  it('shows the usage section only when the office turned it on', () => {
    expect(visibleSections({ ...off, usage: true }).map((s) => s.id)).toEqual(['command', 'monitor', 'analytics', 'usage']);
  });

  it('offers Readiness under Insights only when the office has a release page', () => {
    expect(insightsOptions(on)).toEqual([{ id: null, label: 'Flow' }, { id: 'readiness', label: 'Readiness' }]);
    expect(insightsOptions(off)).toEqual([{ id: null, label: 'Flow' }]);
    expect(insightsOptions(null)).toEqual([{ id: null, label: 'Flow' }]);
  });

  it('a link to a page the office does not have opens the default page instead', () => {
    expect(allowedState({ tab: 'knowledge', run: null, panel: 'audits' }, off)).toEqual({ tab: 'home', run: null, panel: null });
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

function office(menu: Partial<OfficeSettingsView['menu']>, links: OfficeSettingsView['links'] = []): OfficeSettingsView {
  return { ...NO_OFFICE, menu: { ...off, ...menu }, links };
}
const flat = (entries: MenuEntry[]): MenuEntry[] => entries.flatMap((e) => [e, ...flat(e.children)]);

describe('frame menu', () => {
  it('the menu has four entries when release is on, three when off', () => {
    expect(frameMenu(office({ release: true })).map((e) => e.id)).toEqual(['home', 'overview', 'release', 'more']);
    expect(frameMenu(office({ release: false })).map((e) => e.id)).toEqual(['home', 'overview', 'more']);
  });

  it('more lists only what the office can use', () => {
    const more = (v: OfficeSettingsView) => frameMenu(v).find((e) => e.id === 'more')!.children.map((e) => e.id);
    expect(more(office({ knowledge: true }))).toEqual(['all-tasks', 'attention', 'operations', 'knowledge', 'office3d']);
    expect(more(office({ knowledge: false }))).toEqual(['all-tasks', 'attention', 'operations', 'office3d']);
  });

  it('more lists usage only when the office turned it on', () => {
    const more = (v: OfficeSettingsView) => frameMenu(v).find((e) => e.id === 'more')!.children;
    expect(more(office({ usage: true, knowledge: true })).map((e) => e.id)).toEqual(['all-tasks', 'attention', 'operations', 'usage', 'knowledge', 'office3d']);
    expect(more(office({ usage: true })).find((e) => e.id === 'usage')!.target).toEqual({ tab: 'usage', run: null, panel: null });
    expect(more(office({ usage: false })).map((e) => e.id)).not.toContain('usage');
  });

  it('external links come last and open by href', () => {
    const links = [
      { id: 'a', label: 'A', href: 'https://example.test/a' },
      { id: 'b', label: 'B', href: 'https://example.test/b' },
    ];
    const more = frameMenu(office({ knowledge: true }, links)).find((e) => e.id === 'more')!;
    expect(more.children.slice(-2)).toEqual([
      { id: 'link:0', target: null, href: 'https://example.test/a', children: [] },
      { id: 'link:1', target: null, href: 'https://example.test/b', children: [] },
    ]);
    expect(more.children.slice(0, -2).every((e) => e.href === null && e.target !== null)).toBe(true);
  });

  it('every entry opens the page the design names', () => {
    const byId = new Map(flat(frameMenu(office({ release: true, knowledge: true }))).map((e) => [e.id, e.target]));
    expect(byId.get('home')).toEqual({ tab: 'home', run: null, panel: null });
    expect(byId.get('overview')).toEqual({ tab: 'analytics', run: null, panel: null });
    expect(byId.get('release')).toEqual({ tab: 'analytics', run: null, panel: 'readiness' });
    expect(byId.get('all-tasks')).toEqual({ tab: 'monitor', run: null, panel: null });
    expect(byId.get('attention')).toEqual({ tab: 'command', run: null, panel: 'attention' });
    expect(byId.get('operations')).toEqual({ tab: 'command', run: null, panel: 'operations' });
    expect(byId.get('knowledge')).toEqual({ tab: 'knowledge', run: null, panel: null });
    expect(byId.get('office3d')).toEqual({ tab: 'command', run: null, panel: 'office' });
  });

  it('every id the menu can return except links has a label', () => {
    const ids = flat(frameMenu(office({ release: true, knowledge: true, usage: true }, [{ id: 'a', label: 'A', href: 'https://example.test' }])))
      .map((e) => e.id).filter((id) => !id.startsWith('link:'));
    for (const id of ids) expect(Object.keys(MENU_LABEL)).toContain(id);
  });

  it('the active entry follows the URL', () => {
    expect(activeMenuId(parseUrlState(''))).toEqual({ top: 'home', child: null });
    expect(activeMenuId(parseUrlState('?tab=command&view=office-new'))).toEqual({ top: 'more', child: 'office3d' });
    expect(activeMenuId(parseUrlState('?tab=analytics'))).toEqual({ top: 'overview', child: null });
    expect(activeMenuId(parseUrlState('?tab=analytics&view=readiness'))).toEqual({ top: 'release', child: null });
    expect(activeMenuId(parseUrlState('?tab=monitor'))).toEqual({ top: 'more', child: 'all-tasks' });
    expect(activeMenuId(parseUrlState('?tab=command'))).toEqual({ top: 'more', child: 'attention' });
    expect(activeMenuId(parseUrlState('?tab=command&view=operations'))).toEqual({ top: 'more', child: 'operations' });
    expect(activeMenuId(parseUrlState('?tab=command&view=office'))).toEqual({ top: 'more', child: 'office3d' });
    expect(activeMenuId(parseUrlState('?tab=knowledge'))).toEqual({ top: 'more', child: 'knowledge' });
  });

  it('the active entry for the usage page is more > usage', () => {
    expect(activeMenuId(parseUrlState('?tab=usage'))).toEqual({ top: 'more', child: 'usage' });
  });

  it('the usage page falls back to home when it is off', () => {
    const state = parseUrlState('?tab=usage');
    expect(allowedState(state, off)).toEqual({ tab: 'home', run: null, panel: null });
    expect(allowedState(state, { ...off, usage: true })).toEqual({ tab: 'usage', run: null, panel: null });
    expect(allowedState(state, null)).toEqual({ tab: 'usage', run: null, panel: null });
  });

  it('a section the office turned off falls back to home', () => {
    expect(allowedState(parseUrlState('?tab=knowledge'), off)).toEqual({ tab: 'home', run: null, panel: null });
    expect(allowedState(parseUrlState('?tab=home'), off)).toEqual({ tab: 'home', run: null, panel: null });
  });
});
