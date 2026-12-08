/**
 * Central map: screen id -> the Settings page that owns that screen's configuration (settings gear, owner approval 2026-11-27).
 * Adding a screen to the gear is one row here plus `<ScreenSettingsLink screen="..." />` in its header. `tab`/`section` are the keys of SETTINGS_TABS
 * (a test checks every row against it). `adminOnly` mirrors the section of the same name in SETTINGS_TABS. The destination name in the hint comes from
 * the existing settings.section_<tab>_<section> (or settings.tab_<tab>) texts, so nothing is typed twice.
 */
export interface ScreenSettingsTarget { tab: string; section?: string; adminOnly?: boolean }

export const SCREEN_SETTINGS = {
  dashboard: { tab: 'screens', section: 'dashboard' },
  daily_plan: { tab: 'screens', section: 'daily-plan' },
  inbox: { tab: 'alerts', section: 'policy' },
  approvals: { tab: 'workflow', section: 'editor' },
  sites: { tab: 'workflow', section: 'columns' },
  site_locks: { tab: 'workflow', section: 'sequence' },
  register: { tab: 'registers', section: 'columns' },
  register_gecol: { tab: 'registers', section: 'gecol' },
  register_issues: { tab: 'registers', section: 'issue-map' },
  register_contractors: { tab: 'registers', section: 'contractors' },
  contractor_reports: { tab: 'registers', section: 'contractors' },
  templates: { tab: 'data', section: 'imports' },
  template_mapping: { tab: 'data', section: 'mapping' },
  master_import: { tab: 'data', section: 'imports' },
  batch: { tab: 'data', section: 'imports' },
  library_forms: { tab: 'documents', section: 'forms' },
  library_archive: { tab: 'documents', section: 'archive' },
  library_templates: { tab: 'documents', section: 'types' },
  data_hub: { tab: 'screens', section: 'data-hub' },
  field_forms: { tab: 'screens', section: 'field-forms' },
  field_pwa: { tab: 'screens', section: 'field-mode' },

  capacity: { tab: 'screens', section: 'capacity' },

  time_tracking: { tab: 'screens', section: 'time-tracking' },

  site_map: { tab: 'screens', section: 'map' },
  finance_hub: { tab: 'screens', section: 'finance-hub' },
  audit_log: { tab: 'security', section: 'retention' },
  security_alerts: { tab: 'security', section: 'alerts' },
  users: { tab: 'security', section: 'limits' },
  assignments: { tab: 'security', section: 'limits' },
  matrix: { tab: 'workflow', section: 'coverage', adminOnly: true },
  warehouse: { tab: 'screens', section: 'tables' },
  my_work: { tab: 'workflow', section: 'board' },
  site: { tab: 'workflow', section: 'freeze' },
  profile: { tab: 'security', section: 'newdevice' },
  // settings review item 12: the screens that had no gear
  job_runs: { tab: 'data', section: 'health', adminOnly: true },
  deployments: { tab: 'data', section: 'health', adminOnly: true },
  system_log: { tab: 'data', section: 'health', adminOnly: true },
  integrity_runs: { tab: 'data', section: 'health', adminOnly: true },
  mail_delivery: { tab: 'alerts', section: 'mail', adminOnly: true },
  media_library: { tab: 'documents', section: 'media' },
  field_changes: { tab: 'security', section: 'retention' },
  report_builder: { tab: 'data', section: 'export' },
  // item 12, nav coverage: the remaining NAV screens, each on the closest existing section (no new setting)
  workload: { tab: 'workflow', section: 'board' },
  status_updates: { tab: 'workflow', section: 'board' },
  messages: { tab: 'alerts', section: 'threads' },
  absence: { tab: 'security', section: 'limits' },
  roles: { tab: 'security', section: 'limits' },
  groups: { tab: 'security', section: 'limits' },
  delegation: { tab: 'security', section: 'limits' },
  online_sessions: { tab: 'security', section: 'limits' },
  activity_report: { tab: 'security', section: 'retention' },
} as const satisfies Record<string, ScreenSettingsTarget>;

export type ScreenKey = keyof typeof SCREEN_SETTINGS;

/**
 * Every NAV key (components/navItems.ts) -> the SCREEN_SETTINGS row of its gear, or null when the screen has no gear on purpose: the Settings pages
 * themselves (admin.settings, data_reset, recycle_bin) and Announcements. A test fails when a NAV key is missing here.
 */
export const NAV_SCREEN: Record<string, ScreenKey | null> = {
  'my_work': 'my_work',
  'daily_plan': 'daily_plan',
  'timesheet': 'time_tracking',
  'inbox': 'inbox',
  'approvals': 'approvals',
  'workload': 'workload',
  'status_updates': 'status_updates',
  'dashboard': 'dashboard',
  'messages': 'messages',
  'sites': 'sites',
  'dismantle': 'register',
  'procurement': 'register',
  'gecol': 'register_gecol',
  'hlc': 'register',
  'permits_hse': 'register',
  'incidents': 'register',
  'lessons_learned': 'register',
  'invoices': 'register',
  'deliverables': 'register',
  'tools_equipment': 'register',
  'contract_boq': 'register',
  'warranty_dlp': 'register',
  'warehouse': 'warehouse',
  'quality': 'register',
  'issues': 'register_issues',
  'risks': 'register',
  'change_control': 'register',
  'readiness': 'register',
  'as_built': 'register',
  'meetings': 'register',
  'rf_design': 'register',
  'acquisition': 'register',
  'contractors': 'register_contractors',
  'car_dispatcher': 'register',
  'finance_hub': 'finance_hub',
  'financial_advances': 'register',
  'registers.custom': 'register',
  'data_hub': 'data_hub',
  'templates': 'templates',
  'master_import': 'master_import',
  'column_mapping': 'template_mapping',
  'data_reset': null,
  'recycle_bin': null,
  'library.forms': 'library_forms',
  'library.archive': 'library_archive',
  'admin.users': 'users',
  'admin.roles': 'roles',
  'admin.groups': 'groups',
  'admin.delegation': 'delegation',
  'capacity': 'register',
  'absence': 'absence',
  'field': 'field_pwa',
  'admin.matrix': 'matrix',
  'admin.settings': null,
  'admin.online': 'online_sessions',
  'announcements': null,
  'audit': 'audit_log',
  'logs.field_changes': 'field_changes',
  'admin.security_log': 'security_alerts',
  'logs.system': 'system_log',
  'logs.online': 'online_sessions',
  'logs.alerts': 'security_alerts',
  'logs.job_runs': 'job_runs',
  'logs.deployments': 'deployments',
  'logs.activity_report': 'activity_report',
  'logs.integrity': 'integrity_runs',
  'logs.mail': 'mail_delivery',
};

export const screenSettingsPath = (k: ScreenKey) => {
  const r: ScreenSettingsTarget = SCREEN_SETTINGS[k];
  return `/admin/settings/${r.tab}${r.section ? `/${r.section}` : ''}`;
};

/** i18n key of the destination name shown on the second line of the hint. */
export const screenSettingsLabelKey = (k: ScreenKey) => {
  const r: ScreenSettingsTarget = SCREEN_SETTINGS[k];
  return r.section ? `settings.section_${r.tab}_${r.section}` : `settings.tab_${r.tab}`;
};

/** The gear is shown to whoever sees Settings in the side menu (me.effective.nav holds admin.settings); admin-only sections also need a System Admin. */
export function canOpenScreenSettings(me: { is_system_admin?: boolean; effective: { nav: readonly string[] } } | undefined, k: ScreenKey): boolean {
  const r: ScreenSettingsTarget = SCREEN_SETTINGS[k];
  if (!me) return false;
  if (r.adminOnly && !me.is_system_admin) return false;
  return !!me.is_system_admin || me.effective.nav.includes('admin.settings');
}
