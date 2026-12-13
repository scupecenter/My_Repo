/**
 * The groups of the Settings sidebar (Settings redesign, decision 7): Core (how the work runs), Experience (what people see and are told) and
 * Administration (data, people, identity and security), plus the PMO group (must-have P2-1). Every tab of SETTINGS_TABS sits in exactly one group;
 * a test fails when one is missing or twice. The Mail tab sits in Experience with Alerts, as "what is sent to people" (must-have 2).
 * The URLs and the rights of the tabs do not change: this is only how they are listed.
 */
export interface SettingsGroup { key: 'core' | 'experience' | 'administration' | 'pmo'; tabs: readonly string[] }
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { key: 'core', tabs: ['workflow', 'sla', 'registers', 'documents'] },
  { key: 'experience', tabs: ['screens', 'alerts', 'mail', 'connect'] },
  { key: 'administration', tabs: ['data', 'access', 'identity', 'security', 'ai'] },
  // P2-1: the PMO group has no tabs yet — its pages arrive with the PMO packages (see PMO_SETTINGS_AREAS).
  // The group still shows in the sidebar as a header linking to its landing page.
  { key: 'pmo', tabs: [] },
];

/** "What do you want to change?" (variant C): a goal in the person's words and the sections that serve it. Every setting stays reachable under All settings. */
export interface SettingsGoal { key: string; targets: readonly string[] }
export const SETTINGS_GOALS: readonly SettingsGoal[] = [
  { key: 'on_time', targets: ['sla/rules', 'sla/calendar', 'workflow/idle'] },
  { key: 'approvals', targets: ['workflow/editor', 'workflow/coverage', 'workflow/simulate'] },
  { key: 'notified', targets: ['alerts/policy', 'alerts/mail', 'alerts/rules'] },
  { key: 'look', targets: ['screens/dashboard', 'screens/tables', 'screens/interface'] },
  { key: 'data', targets: ['data/imports', 'data/export', 'data/quality'] },
  { key: 'records', targets: ['registers/columns', 'registers/lists', 'registers/custom'] },
  { key: 'who_sees', targets: ['access', 'security/staff', 'security/guests'] },
  { key: 'brand', targets: ['identity', 'screens/login'] },
];

/**
 * The seven PMO settings areas the PMO group links (must-have P2-1). No PMO settings page exists
 * on main yet: each area names the PMO package that brings its page, and `to` stays undefined until
 * that page lands — the landing page then links it, and never shows a dead link. When a PMO package
 * lands its settings page, it sets `to` here to the page's route (for example `/admin/settings/pmo/type`).
 */
export interface PmoSettingsArea { key: string; brings: string; to?: string }
export const PMO_SETTINGS_AREAS: readonly PmoSettingsArea[] = [
  { key: 'type', brings: 'PMO-13 (PMO type)' },
  { key: 'gates', brings: 'PMO-03 (stage gates)' },
  { key: 'benefits', brings: 'PMO-11 (benefits)' },
  { key: 'risks', brings: 'PMO-05 (risks across projects)' },
  { key: 'evm', brings: 'PMO EVM thresholds (earned value)' },
  { key: 'reports', brings: 'PMO-09 (PMO reports)' },
  { key: 'allocation', brings: 'PMO-04 (resource allocation)' },
];
