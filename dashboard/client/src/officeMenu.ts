import type { OfficeSettingsView } from '../../shared/officeSettings';
import { DASHBOARD_SECTIONS } from './views/types';
import type { UrlState } from './navigation';

// What the office has decides what the menu offers. A null menu means the office
// has not answered yet: show only what every office has.
export type OfficeMenu = OfficeSettingsView['menu'];

export const NO_OFFICE: OfficeSettingsView = {
  name: 'AI Dev Office',
  projects: [],
  menu: { release: false, knowledge: false, signals: false, usage: false },
  links: [],
  problems: [],
};

export function visibleSections(menu: OfficeMenu | null): (typeof DASHBOARD_SECTIONS)[number][] {
  // The old header has no home tab; the frame draws its own menu (frameMenu).
  return DASHBOARD_SECTIONS.filter((section) => section.id !== 'home'
    && (section.id !== 'knowledge' || menu?.knowledge === true)
    && (section.id !== 'usage' || menu?.usage === true));
}

export function insightsOptions(menu: OfficeMenu | null): { id: 'readiness' | null; label: string }[] {
  return menu?.release
    ? [{ id: null, label: 'Flow' }, { id: 'readiness', label: 'Readiness' }]
    : [{ id: null, label: 'Flow' }];
}

/** A link to a page the office does not have opens the home page instead. */
export function allowedState(state: UrlState, menu: OfficeMenu | null): UrlState {
  if (!menu) return state;
  if (state.tab === 'knowledge' && !menu.knowledge) return { tab: 'home', run: state.run, panel: null };
  if (state.tab === 'usage' && !menu.usage) return { tab: 'home', run: state.run, panel: null };
  if (state.panel === 'readiness' && !menu.release) return { ...state, panel: null };
  return state;
}

export interface MenuEntry {
  id: string;
  /** Where the entry goes; null for an external link, which opens by href. */
  target: UrlState | null;
  href: string | null;
  children: MenuEntry[];
}

const page = (tab: UrlState['tab'], panel: UrlState['panel'] = null): UrlState => ({ tab, run: null, panel });
const entry = (id: string, target: UrlState, children: MenuEntry[] = []): MenuEntry => ({ id, target, href: null, children });

/** The frame's menu, decided by what the office has. Ids only: labels live in home/homeText.ts. */
export function frameMenu(view: OfficeSettingsView): MenuEntry[] {
  const more: MenuEntry[] = [
    entry('all-tasks', page('monitor')),
    entry('attention', page('command', 'attention')),
    entry('operations', page('command', 'operations')),
    ...(view.menu.usage ? [entry('usage', page('usage'))] : []),
    ...(view.menu.knowledge ? [entry('knowledge', page('knowledge'))] : []),
    entry('office3d', page('command', 'office')),
    ...view.links.map((link, i): MenuEntry => ({ id: `link:${i}`, target: null, href: link.href, children: [] })),
  ];
  return [
    entry('home', page('home')),
    entry('overview', page('analytics')),
    ...(view.menu.release ? [entry('release', page('analytics', 'readiness'))] : []),
    { id: 'more', target: null, href: null, children: more },
  ];
}

/** Which menu entry (and which child of More) the URL is on. */
export function activeMenuId(state: UrlState): { top: string; child: string | null } {
  switch (state.tab) {
    case 'home': return { top: 'home', child: null };
    case 'analytics': return { top: state.panel === 'readiness' ? 'release' : 'overview', child: null };
    case 'monitor': return { top: 'more', child: 'all-tasks' };
    case 'knowledge': return { top: 'more', child: 'knowledge' };
    case 'usage': return { top: 'more', child: 'usage' };
    case 'command':
      return { top: 'more', child: state.panel === 'operations' ? 'operations' : state.panel === 'office' || state.panel === 'office-new' ? 'office3d' : 'attention' };
  }
}
