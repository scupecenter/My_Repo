/**
 * The three groups of the Settings sidebar (Settings redesign, decision 7): Core (how the work runs), Experience (what people see and are told) and
 * Administration (data, people, identity and security). Every tab of SETTINGS_TABS sits in exactly one group; a test fails when one is missing or twice.
 * The URLs and the rights of the tabs do not change: this is only how they are listed.
 */
export interface SettingsGroup { key: 'core' | 'experience' | 'administration'; tabs: readonly string[] }
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { key: 'core', tabs: ['workflow', 'sla', 'registers', 'documents'] },
  { key: 'experience', tabs: ['screens', 'alerts'] },
  { key: 'administration', tabs: ['data', 'access', 'identity', 'security'] },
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
