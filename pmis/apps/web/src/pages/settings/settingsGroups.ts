/**
 * The groups of the Settings sidebar (Settings redesign, decision 7): Core (how the work runs), Experience (what people see and are told) and
 * Administration (data, people, identity and security), plus the PMO group (must-have P2-1). Every tab of SETTINGS_TABS sits in exactly one group;
 * a test fails when one is missing or twice. The Mail tab sits in Experience with Alerts, as "what is sent to people" (must-have 2).
 * The URLs and the rights of the tabs do not change: this is only how they are listed.
 */
export interface SettingsGroup { key: 'core' | 'experience' | 'administration' | 'pmo'; tabs: readonly string[] }

/** The functional hub a settings tab belongs to, or null for a tab outside the catalogue. Every tab sits in exactly one hub (settingsGroups.test.ts). */
export function hubOfTab(tab: string): SettingsGroup | null {
  return SETTINGS_GROUPS.find((g) => g.tabs.includes(tab)) ?? null;
}
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { key: 'core', tabs: ['workflow', 'sla', 'registers', 'documents', 'om'] },
  { key: 'experience', tabs: ['screens', 'alerts', 'mail', 'connect'] },
  { key: 'administration', tabs: ['client-setup', 'data', 'access', 'identity', 'security', 'ai', 'integration'] },
  // P2-1: the PMO tab (overview, export, allocation, reports, advanced) sits in its own group.
  { key: 'pmo', tabs: ['pmo'] },
];

/** "What do you want to change?" (variant C): a goal in the person's words and the sections that serve it. Every setting stays reachable under All settings. */
export interface SettingsGoal { key: string; targets: readonly string[] }
export const SETTINGS_GOALS: readonly SettingsGoal[] = [
  { key: 'on_time', targets: ['sla/rules', 'sla/calendar', 'workflow/idle'] },
  { key: 'approvals', targets: ['workflow/editor', 'workflow/coverage', 'workflow/simulate'] },
  { key: 'notified', targets: ['alerts/policy', 'alerts/mail', 'alerts/rules'] },
  { key: 'look', targets: ['screens/dashboard', 'screens/tables', 'screens/interface'] },
  { key: 'data', targets: ['data/imports', 'data/export', 'data/quality'] },
  { key: 'records', targets: ['registers/columns', 'registers/site-hub', 'registers/lists', 'registers/custom'] },
  { key: 'who_sees', targets: ['access', 'security/staff', 'security/guests'] },
  { key: 'brand', targets: ['identity', 'screens/login', 'client-setup/branding', 'client-setup/footer'] },
];

/**
 * The seven PMO settings areas the PMO group links (must-have P2-1). An area links (`to`) once its
 * settings page exists, and names the PMO package that brings it until then — never a dead link.
 * Type (data/pmo-type), gates (workflow/advanced-ops, StageGatesSettings), reports (pmo/reports) and
 * allocation (pmo/allocation) pages are on main and linked here; benefits, risks and EVM are set by
 * the carriers that land their pages (PMO-11, PMO-05 and the EVM baseline carrier).
 */
export interface PmoSettingsArea { key: string; brings: string; to?: string }
export const PMO_SETTINGS_AREAS: readonly PmoSettingsArea[] = [
  { key: 'type', brings: 'PMO-13 (PMO type)', to: '/admin/settings/data/pmo-type' },
  { key: 'gates', brings: 'PMO-03 (stage gates)', to: '/admin/settings/workflow/advanced-ops' },
  { key: 'benefits', brings: 'PMO-11 (benefits)', to: '/admin/settings/screens/pmo-benefits' },
  { key: 'risks', brings: 'PMO-05 (risks across projects)', to: '/admin/settings/screens/pmo-risk' },
  { key: 'evm', brings: 'PMO EVM thresholds (earned value)', to: '/admin/settings/data/pmo-baseline' },
  { key: 'reports', brings: 'PMO-09 (PMO reports)', to: '/admin/settings/pmo/reports' },
  { key: 'allocation', brings: 'PMO-04 (resource allocation)', to: '/admin/settings/pmo/allocation' },
];
