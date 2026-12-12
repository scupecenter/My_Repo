import { useUiFeatures } from './uiFeatures';
import { DASH_TABS, type DashTab } from '@/pages/dashboardTabs';
import type { TabLayout } from '@/pages/dashboardLayout';

/** One role's view: the dashboard parts it shows and, per part, the cards it hides. Layout only. */
export interface DashRoleView { tabs: DashTab[]; hidden?: Partial<Record<DashTab, string[]>> }
/** Contract 0.15.1291 (migration 1291): FINAL-D5, per-role dashboard views (Settings > Screens > Dashboard). */
export interface UiDashRoleViews { enabled: boolean; roles: Record<string, DashRoleView> }

/** The look before anything is saved (the seed of migration 1291): off, with the owner's defaults ready. */
export const DASH_ROLE_VIEWS_SEED: UiDashRoleViews = {
  enabled: false,
  roles: {
    MANAGEMENT: { tabs: ['pmo', 'cw', 'te'], hidden: {} },
    PM: { tabs: ['pmo'], hidden: {} },
    CW_TL: { tabs: ['cw'], hidden: {} },
    TE_TL: { tabs: ['te'], hidden: {} },
  },
};

export function useDashRoleViews(): UiDashRoleViews {
  const d = (useUiFeatures() as unknown as { dash_role_views?: Partial<UiDashRoleViews> }).dash_role_views;
  return { ...DASH_ROLE_VIEWS_SEED, ...d };
}

/**
 * The tabs a user's roles show, narrowed from the tabs the server already allows (this only narrows, it never widens access).
 * A held role with no entry shows everything, so the tabs are the union over the roles held. Off, or no role held: no change.
 */
export function roleViewTabs(cfg: UiDashRoleViews, roleCodes: readonly string[], allowed: readonly DashTab[]): DashTab[] {
  if (!cfg.enabled || roleCodes.length === 0) return [...allowed];
  const shown = new Set<DashTab>();
  for (const c of roleCodes) {
    const e = cfg.roles[c];
    if (!e) return [...allowed];
    for (const t of e.tabs) shown.add(t);
  }
  const out = DASH_TABS.filter((t) => shown.has(t) && allowed.includes(t));
  return out.length > 0 ? out : [...allowed];
}

/** The cards hidden on one tab: only those every held role hides (a role with no entry hides none). */
export function roleViewHidden(cfg: UiDashRoleViews, roleCodes: readonly string[], tab: DashTab): string[] {
  if (!cfg.enabled || roleCodes.length === 0) return [];
  let acc: string[] | null = null;
  for (const c of roleCodes) {
    const h = cfg.roles[c]?.hidden?.[tab] ?? [];
    acc = acc === null ? [...h] : acc.filter((x) => h.includes(x));
  }
  return acc ?? [];
}

/** The layout of a tab with the role's hidden cards added. The user's own saved layout wins, so it is returned as it is. */
export function applyRoleHidden(layout: TabLayout | undefined, own: boolean, hide: readonly string[]): TabLayout | undefined {
  if (own || hide.length === 0) return layout;
  const base = layout ?? { order: [], hidden: [] };
  return { ...base, hidden: [...new Set([...base.hidden, ...hide])] };
}
