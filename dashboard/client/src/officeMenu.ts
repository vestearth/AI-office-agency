import type { OfficeSettingsView } from '../../shared/officeSettings';
import { DASHBOARD_SECTIONS, type DashboardPanel, type DashboardSection } from './views/types';

// What the office has decides what the menu offers. A null menu means the office
// has not answered yet: show only what every office has.
export type OfficeMenu = OfficeSettingsView['menu'];
type UrlState = { tab: DashboardSection | null; run: string | null; panel: DashboardPanel };

export const NO_OFFICE: OfficeSettingsView = {
  name: 'AI Dev Office',
  projects: [],
  menu: { release: false, knowledge: false, signals: false },
  links: [],
  problems: [],
};

export function visibleSections(menu: OfficeMenu | null): (typeof DASHBOARD_SECTIONS)[number][] {
  return DASHBOARD_SECTIONS.filter((section) => section.id !== 'knowledge' || menu?.knowledge === true);
}

export function insightsOptions(menu: OfficeMenu | null): { id: 'readiness' | null; label: string }[] {
  return menu?.release
    ? [{ id: null, label: 'Flow' }, { id: 'readiness', label: 'Readiness' }]
    : [{ id: null, label: 'Flow' }];
}

/** A link to a page the office does not have opens the default page instead. */
export function allowedState(state: UrlState, menu: OfficeMenu | null): UrlState {
  if (!menu) return state;
  if (state.tab === 'knowledge' && !menu.knowledge) return { tab: null, run: state.run, panel: null };
  if (state.panel === 'readiness' && !menu.release) return { ...state, panel: null };
  return state;
}
