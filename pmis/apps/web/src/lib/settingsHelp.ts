import { SCREEN_SETTINGS, type ScreenKey } from './screenSettings';

/** SL-12: where each screen opens (only screens with one fixed address; a register or a record has none, so it is not listed). */
export const SCREEN_ROUTES: Partial<Record<ScreenKey | 'login' | 'inbox_triage', string>> = {
  dashboard: '/dashboard', daily_plan: '/my-work/daily-plan', inbox: '/inbox', approvals: '/approvals', sites: '/sites', site_locks: '/sites', site: '/sites', my_work: '/my-work',
  templates: '/templates', master_import: '/templates/master-import', batch: '/templates', template_mapping: '/templates/mapping',
  library_forms: '/library/forms', library_archive: '/library/archive', library_templates: '/library/templates',
  data_hub: '/data-hub', field_pwa: '/field', finance_hub: '/finance-hub', audit_log: '/audit', security_alerts: '/admin/logs/alerts',
  users: '/admin/users', assignments: '/admin/assignments', matrix: '/admin/matrix', warehouse: '/warehouse', profile: '/profile', contractor_reports: '/companies', register_contractors: '/companies',
  login: '/login',
};

/** Screens that use a section but are not the section's own "gear" owner (SCREEN_SETTINGS): the SLA clock shows on the work screens, and so on. */
const ALSO: Record<string, (keyof typeof SCREEN_ROUTES)[]> = {
  'sla/rules': ['my_work', 'approvals', 'dashboard'],
  'sla/calendar': ['my_work', 'approvals', 'dashboard'],
  'sla/weights': ['dashboard'],
  'workflow/idle': ['inbox', 'my_work'],
  'alerts/policy': ['inbox'],
  'alerts/rules': ['inbox'],
  'alerts/push': ['inbox'],
  'screens/tables': ['sites', 'my_work', 'approvals'],
  'screens/interface': ['inbox', 'approvals', 'sites', 'my_work'],
  'screens/login': ['login'],
  'documents/types': ['library_forms', 'library_archive'],
  'documents/forms': ['library_forms'],
  'documents/media': [],
};

/** The screens that use a Settings section, in a stable order, each with its address. */
export function whereUsed(tab: string, section: string): { key: string; to: string }[] {
  const keys = new Set<string>(ALSO[`${tab}/${section}`] ?? []);
  for (const [screen, r] of Object.entries(SCREEN_SETTINGS) as [ScreenKey, { tab: string; section?: string }][]) {
    if (r.tab === tab && r.section === section) keys.add(screen);
  }
  const seen = new Set<string>();
  const out: { key: string; to: string }[] = [];
  for (const k of keys) {
    const to = (SCREEN_ROUTES as Record<string, string | undefined>)[k];
    if (!to || seen.has(to)) continue;
    seen.add(to); out.push({ key: k, to });
  }
  return out;
}
