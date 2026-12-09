/**
 * The data of the Settings navigation (tabs and their sections), kept in lib so the Settings screens, the Settings search (SL-1)
 * and the command bar all read the one catalogue without importing the page tree.
 */
export interface SettingsSection { key: string; adminOnly?: boolean }
/** `advanced`: a rarely used tab; Basic mode (the personal settings_mode) hides it behind "Show advanced". The URL and the rights are unchanged, and the search still finds it. */
export interface SettingsTab { key: string; sections: SettingsSection[]; advanced?: boolean }

/** The tabs of Administration > Settings (F19, and the dashboard tab of F20). Tabs with sections show a sub-navigation inside the tab. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  // Settings merge (owner approved 2026-11-25): Calendar + SLA rules + Weights all feed the SLA clock
  { key: 'sla', sections: [{ key: 'rules' }, { key: 'calendar' }, { key: 'weights' }, { key: 'scope-flags' }] },
  { key: 'workflow', sections: [{ key: 'editor' }, { key: 'columns' }, { key: 'sequence' }, { key: 'freeze' }, { key: 'idle' }, { key: 'board' }, { key: 'coverage', adminOnly: true }, { key: 'simulate', adminOnly: true }, { key: 'levels', adminOnly: true }, { key: 'advanced-ops', adminOnly: true }] },
  // Lists (the dropdown catalogues, old ddl tab) now sit next to the register columns that use them
  { key: 'registers', sections: [{ key: 'columns' }, { key: 'custom' }, { key: 'intake' }, { key: 'lists' }, { key: 'warehouse-lots' }, { key: 'contractors' }, { key: 'gecol' }, { key: 'derive' }, { key: 'team-scope' }, { key: 'issue-map' }, { key: 'acceptance' }, { key: 'recycle', adminOnly: true }] },
  // W5: the Document Library section is now named Document types (the old documents/library route redirects); Form templates and Archive are new
  { key: 'documents', sections: [{ key: 'types' }, { key: 'forms' }, { key: 'archive' }, { key: 'media' }, { key: 'pages' }, { key: 'numbering' }, { key: 'search', adminOnly: true }] },
  { key: 'data', advanced: true, sections: [{ key: 'start', adminOnly: true }, { key: 'imports' }, { key: 'mapping' }, { key: 'historical' }, { key: 'counts', adminOnly: true }, { key: 'export' }, { key: 'bundle', adminOnly: true }, { key: 'bi', adminOnly: true }, { key: 'structure', adminOnly: true }, { key: 'quality' }, { key: 'reset', adminOnly: true }, { key: 'health', adminOnly: true }, { key: 'changes', adminOnly: true }, { key: 'training', adminOnly: true }, { key: 'file-limits', adminOnly: true }, { key: 'schedules', adminOnly: true }, { key: 'values', adminOnly: true }] },
  // M5 (2200): the Mail section: the module switch and the shared inboxes are System Admin; the mailbox is personal
  { key: 'mail', sections: [{ key: 'mailbox' }, { key: 'module', adminOnly: true }, { key: 'shared', adminOnly: true }] },
  // Notification policy + Mail kinds (admin only): both are what is sent to people
  { key: 'alerts', sections: [{ key: 'overview' }, { key: 'policy' }, { key: 'expiry', adminOnly: true }, { key: 'threads' }, { key: 'mail', adminOnly: true }, { key: 'automation', adminOnly: true }, { key: 'outbound', adminOnly: true }, { key: 'access-requests', adminOnly: true }, { key: 'rules', adminOnly: true }, { key: 'triggers', adminOnly: true }, { key: 'push', adminOnly: true }] },
  // DLP months is a data-protection rule, so it moved here from SLA
  // N-050: the whole tab is hidden from view-only roles (useSecurityVisible); 'pages' is where a System Admin allows a role
  { key: 'security', advanced: true, sections: [{ key: 'staff' }, { key: 'retention' }, { key: 'dlp' }, { key: 'locks' }, { key: 'limits' }, { key: 'alerts' }, { key: 'support' }, { key: 'guests' }, { key: 'newdevice' }, { key: 'passkeys' }, { key: 'pages' }, { key: 'tokens' }, { key: 'explain' }, { key: 'review', adminOnly: true }, { key: 'viewlog', adminOnly: true }, { key: 'emailin', adminOnly: true }, { key: 'signinblock', adminOnly: true }] },
  // Screens: what users see by default (Dashboard, Display menu of the tables, My Work Daily Plan). Records (V5) is personal: each user sets their own
  { key: 'screens', sections: [{ key: 'dashboard' }, { key: 'tables' }, { key: 'records' }, { key: 'daily-plan' }, { key: 'goals' }, { key: 'pm-schedules' }, { key: 'motion' }, { key: 'login' }, { key: 'capacity' }, { key: 'interface' }, { key: 'time-tracking' }, { key: 'data-hub' }, { key: 'finance-hub' }, { key: 'field-mode' }, { key: 'field-forms' }, { key: 'map' }, { key: 'weather' }, { key: 'marketplace-approvals', adminOnly: true }] },
  // People and access: Users, Assignments, Roles, Permission profiles, Groups, Delegation and the Responsibility Matrix stay their own screens; Settings lists them so there is one place to start
  { key: 'access', sections: [] },
  { key: 'identity', advanced: true, sections: [] },
];
