import type { Concept } from '@/lib/icons';

/**
 * Menu hierarchy (PMO register unification, cross-cutting item 41): Dashboard (display only) > Steering Committee
 * (above PMO; its entry is added by its own carrier and pinned to 'steering' in navLayout) > PMO (the central
 * registers and operational hubs: Car Dispatcher, Financial Hub, Assignment Hub; Custody and Invoices stay
 * independent registers that the Financial Hub reads, never a third register) > Projects (Plan, Tasks, Site Hub;
 * Dismantle is a Site Hub sub-menu inside the project, never PMO) > Connect > Notifications (one central unit,
 * not part of Connect) > AI/Ask > Work/Data/Library/Logs > Settings. Group ids 'home', 'registers',
 * 'site_register' and 'admin' are kept from the previous layout so saved layouts and catalogue rows stay valid;
 * their labels now read Dashboard, PMO, Projects and Settings. Keys and routes are unchanged.
 */

export const NAV: { key: string; to: string; icon: Concept; group: 'home' | 'steering' | 'registers' | 'site_register' | 'connect' | 'notifications' | 'ai' | 'work' | 'data' | 'library' | 'logs' | 'admin' }[] = [
  { key: 'my_work', to: '/my-work', icon: 'home', group: 'work' },
  // 0149 (W7): My Work > Daily Plan
  { key: 'daily_plan', to: '/my-work/daily-plan', icon: 'dailyPlan', group: 'site_register' },
  { key: 'inbox', to: '/inbox', icon: 'inbox', group: 'registers' },
  { key: 'mail', to: '/mail', icon: 'mail', group: 'connect' }, // 2200 (M5): the Mail section
  { key: 'approvals', to: '/approvals', icon: 'approval', group: 'registers' },
  { key: 'workload', to: '/workload', icon: 'workload', group: 'registers' },
  { key: 'portfolios', to: '/portfolios', icon: 'dashboard', group: 'site_register' },
  { key: 'status_updates', to: '/status-updates', icon: 'weekly', group: 'work' },
  { key: 'dashboard', to: '/dashboard', icon: 'dashboard', group: 'home' },
  // PMO dashboards (3977): display-only live readings; every card opens the owning hub, no work is done here
  // 12340: the steering committee is its own heading above PMO (the highest approval authority, not a PMO sub-screen)
  { key: 'steering_committee', to: '/steering-committee', icon: 'approval', group: 'steering' },
  { key: 'pmo_dashboards', to: '/pmo/dashboards', icon: 'dashboard', group: 'home' },
  { key: 'pmo', to: '/pmo', icon: 'dashboard', group: 'registers' },
  { key: 'pmo_command_center', to: '/pmo/command-center', icon: 'dashboard', group: 'registers' },
  { key: 'pmo_control', to: '/pmo/control/changes', icon: 'dashboard', group: 'registers' },
  { key: 'pmo_strategies', to: '/pmo/strategies', icon: 'dashboard', group: 'registers' },
  // Ask (3210/9939): drawn only while the one Ask gate (useAskGate) is visible (Shell and the command palette filter it otherwise)
  { key: 'ask', to: '/ask', icon: 'ask', group: 'ai' },
  { key: 'messages', to: '/connect/chat', icon: 'message', group: 'connect' },
  // 0.15.1661: the AI screen (one tab per feature); opens for anyone with the ai module view right
  { key: 'ai', to: '/ai', icon: 'message', group: 'ai' },
  { key: 'sites', to: '/sites', icon: 'site', group: 'site_register' },
  // Dismantle has no entry here: it is a Site Hub sub-menu inside Projects (project execution, like CW), reached under Site 360°, never an independent register and never PMO.
  { key: 'procurement', to: '/registers/procurement', icon: 'procurement', group: 'registers' },
  { key: 'gecol', to: '/registers/gecol', icon: 'power', group: 'registers' },
  { key: 'hlc', to: '/registers/hlc', icon: 'fiber', group: 'registers' },
  { key: 'permits_hse', to: '/registers/permits_hse', icon: 'permit', group: 'registers' },
  { key: 'incidents', to: '/registers/incidents', icon: 'issue', group: 'registers' },
  { key: 'lessons_learned', to: '/registers/lessons_learned', icon: 'handover', group: 'registers' },
  { key: 'invoices', to: '/registers/invoices', icon: 'handover', group: 'registers' },
  { key: 'deliverables', to: '/registers/deliverables', icon: 'handover', group: 'registers' },
  { key: 'tools_equipment', to: '/registers/tools_equipment', icon: 'handover', group: 'registers' },
  { key: 'permit_to_work', to: '/registers/permit_to_work', icon: 'permit', group: 'registers' },
  { key: 'ehs_certificates', to: '/registers/ehs_certificates', icon: 'permit', group: 'registers' },
  { key: 'ppe_issues', to: '/registers/ppe_issues', icon: 'permit', group: 'registers' },
  { key: 'sms_connectors', to: '/registers/sms_connectors', icon: 'handover', group: 'registers' },
  { key: 'calendar_connectors', to: '/registers/calendar_connectors', icon: 'handover', group: 'registers' },
  { key: 'site_daily_reports', to: '/registers/site_daily_reports', icon: 'handover', group: 'registers' },
  { key: 'contract_boq', to: '/registers/contract_boq', icon: 'handover', group: 'registers' },
  { key: 'contract_lifecycle', to: '/contract-lifecycle', icon: 'handover', group: 'registers' }, // PMO-12 (9636): contract lifecycle
  { key: 'acceptance_tests', to: '/registers/acceptance_tests', icon: 'handover', group: 'registers' },
  { key: 'warranty_dlp', to: '/registers/warranty_dlp', icon: 'handover', group: 'registers' },
  { key: 'hse_indicators', to: '/registers/hse_indicators', icon: 'permit', group: 'registers' },
  { key: 'tenders', to: '/registers/tenders', icon: 'handover', group: 'registers' },
  { key: 'corrective_work_orders', to: '/registers/corrective_work_orders', icon: 'handover', group: 'registers' },
  // PMO-11 (9628): Benefits Realization Management (BRM).
  { key: 'benefits_realization', to: '/registers/benefits_realization', icon: 'handover', group: 'registers' },
  { key: 'benefit_reviews', to: '/registers/benefit_reviews', icon: 'handover', group: 'registers' },
  { key: 'warehouse', to: '/warehouse', icon: 'warehouse', group: 'registers' },
  { key: 'assets', to: '/assets', icon: 'asset', group: 'registers' }, // 999611: asset register
  { key: 'quality', to: '/registers/quality', icon: 'quality', group: 'registers' },
  { key: 'issues', to: '/registers/issues', icon: 'issue', group: 'registers' },
  { key: 'risks', to: '/registers/risks', icon: 'late', group: 'registers' },
  { key: 'change_control', to: '/registers/change_control', icon: 'change', group: 'registers' },
  { key: 'readiness', to: '/registers/readiness_handover', icon: 'handover', group: 'registers' },
  { key: 'as_built', to: '/registers/as_built', icon: 'asbuilt', group: 'registers' },
  { key: 'meetings', to: '/registers/meetings', icon: 'meeting', group: 'registers' },
  { key: 'rf_design', to: '/registers/rf_design', icon: 'rf', group: 'registers' },
  { key: 'acquisition', to: '/registers/acquisition', icon: 'acquisition', group: 'registers' },
  { key: 'contractors', to: '/companies', icon: 'contractor', group: 'registers' },
  { key: 'field_assignments', to: '/registers/field_assignments', icon: 'handover', group: 'registers' },
  { key: 'staff_competencies', to: '/registers/staff_competencies', icon: 'handover', group: 'registers' },
  { key: 'car_dispatcher', to: '/registers/car_dispatcher', icon: 'dismantle', group: 'registers' },
  { key: 'finance_hub', to: '/finance-hub', icon: 'financeHub', group: 'registers' },
  { key: 'financial_advances', to: '/registers/financial_advances', icon: 'procurement', group: 'registers' },
  { key: 'registers.custom', to: '/custom-registers', icon: 'dismantle', group: 'registers' },
  // decision 4 (2026-11-29): Templates, Master import and comparison and Column mapping are tabs of the Data hub page (their keys stay in the catalogue, hidden)
  { key: 'data_hub', to: '/data-hub', icon: 'dataHub', group: 'data' },
  // Integration (spec erp-linkage): the standalone menu of the ERP ops screens; the door accepts admin.integrations or, during the transition, admin.settings
  { key: 'integration', to: '/integration', icon: 'integration', group: 'data' },
  { key: 'data_reset', to: '/admin/settings/data/reset', icon: 'dataReset', group: 'data' },
  { key: 'recycle_bin', to: '/admin/settings/registers/recycle', icon: 'recycleBin', group: 'data' },
  // W5 (owner decision 2026-11-23): the main menu Library, between Data entry and Administration
  { key: 'library.forms', to: '/library/forms', icon: 'forms', group: 'library' },
  { key: 'library.archive', to: '/library/archive', icon: 'archive', group: 'library' },
  // decision 6 (2026-11-29): the Library menu also lists Document templates (shown while the Templates tab is, see useLibraryTemplatesAllowed) and the Photo gallery
  { key: 'library.templates', to: '/library/templates', icon: 'template', group: 'library' },
  { key: 'library.media', to: '/library/media', icon: 'camera', group: 'library' },
  // 2732 (N-135): the Knowledge Base, SOP wiki; shown only while the module is on (Settings > Screens > Knowledge Base)
  { key: 'knowledge_base', to: '/knowledge-base', icon: 'handbook', group: 'library' },
  { key: 'library.wiki', to: '/wiki', icon: 'document', group: 'library' },
  { key: 'library.docs', to: '/docs', icon: 'document', group: 'library' },
  { key: 'admin.users', to: '/admin/users', icon: 'people', group: 'admin' },
  { key: 'admin.roles', to: '/admin/roles', icon: 'role', group: 'admin' },
  { key: 'admin.groups', to: '/admin/groups', icon: 'group', group: 'admin' },
  { key: 'admin.delegation', to: '/admin/delegation', icon: 'delegation', group: 'admin' },
  // 0666: resource capacity planning (crews and skills against the planned tasks)
  { key: 'capacity', to: '/capacity', icon: 'capacity', group: 'registers' },
  // 9669 (PMO-04): dated resource allocation by hours or percentages, request-and-commit, conflicts and simulation
  { key: 'pmo_allocation', to: '/pmo/allocation', icon: 'capacity', group: 'registers' },
  { key: 'absence', to: '/absence', icon: 'absence', group: 'work' },
  // 0411: Work > Field mode (the narrow offline screen of the site teams; the entry shows only while the setting is on)
  { key: 'timesheet', to: '/my-work/timesheet', icon: 'dailyPlan', group: 'work' },
  { key: 'field', to: '/field', icon: 'camera', group: 'work' },
  { key: 'admin.matrix', to: '/admin/matrix', icon: 'matrix', group: 'admin' },
  { key: 'admin.settings', to: '/admin/settings', icon: 'settings', group: 'admin' },
  { key: 'admin.online', to: '/admin/online', icon: 'online', group: 'admin' },
  { key: 'announcements', to: '/admin/announcements', icon: 'announcement', group: 'notifications' },
  { key: 'audit', to: '/audit', icon: 'audit', group: 'logs' },
  { key: 'logs.field_changes', to: '/admin/logs/field-changes', icon: 'fieldChanges', group: 'logs' },
  { key: 'admin.security_log', to: '/admin/security-log', icon: 'securityLog', group: 'logs' },
  { key: 'logs.system', to: '/admin/logs/system', icon: 'issue', group: 'logs' },
  { key: 'logs.online', to: '/admin/logs/online', icon: 'online', group: 'logs' },
  { key: 'logs.alerts', to: '/admin/logs/alerts', icon: 'alerts', group: 'logs' },
  { key: 'logs.job_runs', to: '/admin/logs/job-runs', icon: 'jobRuns', group: 'logs' },
  { key: 'logs.deployments', to: '/admin/logs/deployments', icon: 'deployments', group: 'logs' },
  { key: 'logs.activity_report', to: '/admin/logs/activity-report', icon: 'report', group: 'logs' },
  { key: 'logs.integrity', to: '/admin/logs/integrity', icon: 'integrity', group: 'logs' },
  { key: 'logs.mail', to: '/admin/logs/mail', icon: 'mail', group: 'logs' },
  { key: 'logs.jobs', to: '/admin/jobs', icon: 'jobRuns', group: 'logs' },
];

/** Entries opened by a grant rather than by the server's module list (security log, online now). */
export const BY_GRANT: Record<string, string> = {
  'admin.security_log': 'view_security_log', 'admin.online': 'manage_users', audit: 'view_audit', 'logs.field_changes': 'view_audit', 'logs.activity_report': 'view_audit',
};
/** Entries shown when the caller may use any one of these modules (0.12.9, P4b: the contractors reports and the read-only match table, Q147). */
export const ANY_OF: Record<string, string[]> = { integration: ['admin.integrations', 'admin.settings'], contractors: ['procurement', 'contractors'], data_hub: ['templates'], finance_hub: ['financial_advances', 'invoices'], column_mapping: ['templates'], field: ['my_work'] };
/**
 * Entries opened by `view` on a module that is not a screen of the server's module list (the rule of the API: a System Admin, or view on the module; a full
 * delegation holds view on every module). The System Log (owner request 2026-11-09): GET /system-log answers 403 to anyone else (log_can_read_ops).
 */
export const BY_MODULE_VIEW: Record<string, string> = { 'steering_committee': 'dashboard', 'pmo_dashboards': 'dashboard', 'pmo': 'dashboard', 'pmo_command_center': 'dashboard', 'pmo_control': 'dashboard', 'pmo_strategies': 'dashboard', 'ai': 'ai', 'logs.system': 'admin.system_log', 'library.forms': 'sites.documents', 'library.archive': 'sites.documents', 'library.media': 'sites.documents', 'library.templates': 'sites.documents', 'library.wiki': 'library', 'library.docs': 'library' };
export const BY_MODULE_VIEW: Record<string, string> = { 'steering_committee': 'dashboard', 'pmo_dashboards': 'dashboard', 'pmo': 'dashboard', 'ai': 'ai', 'logs.system': 'admin.system_log', 'logs.jobs': 'admin.system_log', 'library.forms': 'sites.documents', 'library.archive': 'sites.documents', 'library.media': 'sites.documents', 'library.templates': 'sites.documents', 'library.wiki': 'library', 'library.docs': 'library' };
/** Entries only a System Admin sees (the server answers 403 to anyone else). */
export const ADMIN_ONLY = new Set(['master_import', 'data_reset', 'recycle_bin', 'logs.online', 'logs.alerts', 'logs.jobs', 'logs.job_runs', 'logs.deployments', 'logs.integrity', 'logs.mail']);
export type NavItem = (typeof NAV)[number];

/** The pages that belong to the Data hub but sit outside /data-hub (a template batch opened from its tab): the menu keeps Data hub highlighted. */
export const isDataHubPath = (pathname: string): boolean => pathname === '/templates/batches' || pathname.startsWith('/templates/batches/');
