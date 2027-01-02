/**
 * The permission catalogue: the modules and screens the grid editor offers, and the closed list of delegable rights with
 * the (module, action) grants each right is stored as. There is no catalogue table in the database (module keys are free
 * text in permission_grants, delegation_grants and the assignment modules), so the list lives here. It uses the same
 * vocabulary as the reference seed (migration 0013) and the keys the database functions check (app_can, idm_actor,
 * app_actor_is_admin).
 */

export interface ModuleDef {
  key: string;
  name_en: string;
  screens?: { key: string; name_en: string }[];
  /** Actions that make sense for the module; the editor offers these. */
  actions: string[];
}

const OPERATIONAL = ['view', 'create', 'edit', 'delete', 'approve', 'comment', 'recommend', 'export', 'import', 'download_documents', 'view_audit'];
const READ_ONLY = ['view', 'export'];
const CONFIG = ['view', 'create', 'edit', 'delete'];

export const MODULES: ModuleDef[] = [
  { key: 'sites', name_en: 'Sites', screens: [{ key: 'sites.documents', name_en: 'Site documents' }, { key: 'sites.gis', name_en: 'GIS network layer' }], actions: OPERATIONAL },
  // W5 (0.15.70): Library > Forms. `create` on library.forms is "Documents: generate" (a filled document for a site of the region), besides the L1 holder of the task.
  { key: 'library', name_en: 'Library', screens: [{ key: 'library.forms', name_en: 'Forms (Documents: generate)' }, { key: 'library.archive', name_en: 'Archive' }, { key: 'library.wiki', name_en: 'Wiki' }, { key: 'library.docs', name_en: 'Collaborative docs' }], actions: ['view', 'create'] },
  { key: 'approvals', name_en: 'Approvals', actions: ['view', 'approve', 'comment', 'recommend', 'view_audit'] },
  { key: 'my_work', name_en: 'My Work', actions: ['view'] },
  // 0.15.9416 (M4): attendance.read lets a person read the daily report and the payroll figures of the regions of the grant (approved by the owner 2026-12-02). Deciding and adjusting stay admin.settings.
  { key: 'attendance', name_en: 'Attendance', actions: ['view'] },
  // 0.15.1452 (ENG-12): time.view lets a person see the submitted timesheets of the regions of the grant (approving still needs approvals.approve)
  { key: 'time', name_en: 'Time tracking', actions: ['view'] },
  // 0149 (W7): My Work > Daily Plan; who edits and who locks is the Matrix row daily_plan (L1, L2), the unlock is the override overrides.unlock
  { key: 'daily_plan', name_en: 'Daily Plan', actions: ['view', 'export'] },
  // 2200 (M5): the per-employee company mailbox; the owner alone, granted per role
  { key: 'mail.self', name_en: 'Mail (own mailbox)', actions: ['view'] },
  { key: 'dashboard', name_en: 'Dashboard', actions: READ_ONLY },
  { key: 'reports', name_en: 'Reports', actions: [...READ_ONLY, 'draft', 'edit_definition', 'publish', 'propose_data', 'approve_data', 'certify', 'share', 'design'] }, // 11720 six report permissions; C1-14 reports.certify, C1-5 (10280) reports.design
  // 10000 (R1-1, m-42): the reports unit is no longer read-only — schedule a report, share it, set an alert on it, notify
  // company contacts about it, or configure Reports settings. Each action is granted only to its own holders (see RIGHT_GRANTS).
  { key: 'reports', name_en: 'Reports', actions: ['view', 'export', 'edit', 'schedule', 'share', 'alert', 'notify_contacts', 'configure', 'manage_folders', 'manage_templates'] },
  { key: 'templates', name_en: 'Templates', actions: ['view', 'create', 'edit', 'import', 'download_documents'] },
  { key: 'procurement', name_en: 'Procurement (PR/PO/WO)', actions: OPERATIONAL },
  { key: 'contractors', name_en: 'Contractors', actions: OPERATIONAL },
  { key: 'rf_design', name_en: 'RF survey and design', actions: OPERATIONAL },
  { key: 'acquisition', name_en: 'Acquisition', actions: OPERATIONAL },
  { key: 'gecol', name_en: 'GECOL power', actions: OPERATIONAL },
  { key: 'hlc', name_en: 'HLC fiber', actions: OPERATIONAL },
  { key: 'permits_hse', name_en: 'Permits and HSE', actions: OPERATIONAL },
  { key: 'warehouse', name_en: 'Warehouse', actions: OPERATIONAL },
  { key: 'assets', name_en: 'Assets', actions: OPERATIONAL }, // 999611: asset register, PM and disposal
  { key: 'quality', name_en: 'Quality', actions: OPERATIONAL },
  { key: 'issues', name_en: 'Issue Log', actions: OPERATIONAL },
  { key: 'risks', name_en: 'Risk Register', actions: OPERATIONAL },
  { key: 'change_control', name_en: 'Change Control', actions: OPERATIONAL },
  { key: 'readiness', name_en: 'Readiness and Handover', actions: OPERATIONAL },
  { key: 'as_built', name_en: 'As-Built', actions: OPERATIONAL },
  { key: 'meetings', name_en: 'Meetings', actions: OPERATIONAL },
  { key: 'dismantle', name_en: 'Dismantle', actions: OPERATIONAL },
  { key: 'car_dispatcher', name_en: 'Car Dispatcher', actions: OPERATIONAL },
  { key: 'financial_advances', name_en: 'Financial Advances', actions: OPERATIONAL },
  { key: 'incidents', name_en: 'Incidents & Security', actions: OPERATIONAL },
  { key: 'lessons_learned', name_en: 'Lessons Learned', actions: OPERATIONAL },
  { key: 'invoices', name_en: 'Invoices', actions: OPERATIONAL },
  { key: 'deliverables', name_en: 'Deliverables', actions: OPERATIONAL },
  { key: 'tools_equipment', name_en: 'Tools & Equipment', actions: OPERATIONAL },
  // 999685 (item 178): QR labels over sites, warehouse lots/serials, tools, vehicles, as-built and deliverables; the entity module right still decides each label.
  { key: 'qr', name_en: 'QR labels', screens: [{ key: 'qr.labels', name_en: 'QR labels' }], actions: ['view', 'create', 'edit', 'export', 'view_audit'] },
  { key: 'sms_connectors', name_en: 'SMS Connectors', actions: OPERATIONAL },
  { key: 'calendar_connectors', name_en: 'Calendar Connectors', actions: OPERATIONAL },
  { key: 'permit_to_work', name_en: 'Permit to Work', actions: OPERATIONAL },
  { key: 'ehs_certificates', name_en: 'EHS Certificates', actions: OPERATIONAL },
  { key: 'ppe_issues', name_en: 'PPE Issues', actions: OPERATIONAL },
  { key: 'contract_boq', name_en: 'Contract Quantities (BOQ)', actions: OPERATIONAL },
  { key: 'acceptance_tests', name_en: 'Acceptance Tests & Commissioning', actions: OPERATIONAL },
  { key: 'warranty_dlp', name_en: 'Warranty / DLP Tracker', actions: OPERATIONAL },
  { key: 'site_daily_reports', name_en: 'Site Daily Report', actions: OPERATIONAL },
  { key: 'hse_indicators', name_en: 'HSE Indicators', actions: OPERATIONAL },
  { key: 'tenders', name_en: 'Bids & Tenders', actions: OPERATIONAL },
  { key: 'corrective_work_orders', name_en: 'Field Work Orders', actions: OPERATIONAL },
  { key: 'field_assignments', name_en: 'Field Assignments', actions: OPERATIONAL }, // 999641: separated from Procurement
  { key: 'staff_competencies', name_en: 'Staff Competencies', actions: OPERATIONAL }, // 999651: seeded register, no longer a ghost
  // PMO-11 (9628): Benefits Realization Management (BRM).
  { key: 'benefits_realization', name_en: 'Benefits Realization', actions: OPERATIONAL },
  { key: 'benefit_reviews', name_en: 'Benefit Realization Reviews', actions: OPERATIONAL },
  { key: 'absence', name_en: 'Absence', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'ai', name_en: 'AI assistant', screens: [{ key: 'ai.pmo', name_en: 'PMO portfolio, benefits, finance and governance' }, { key: 'ai.governance', name_en: 'AI governance, quality, monitoring and security' }, { key: 'ai.automation', name_en: 'AI automation' }, { key: 'ai.ops', name_en: 'AI operations manager' }, { key: 'ai.mobile', name_en: 'Connect Mobile AI' }, { key: 'ai.reports', name_en: 'AI reports' }, { key: 'ai.wbs', name_en: 'WBS, workflow and launch planning' }], actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'view_audit', 'administer'] },
  { key: 'messages', name_en: 'Messages', actions: ['view', 'create'] },
  { key: 'channels', name_en: 'Channels', actions: ['administer'] },
  { key: 'announcements', name_en: 'Announcements', actions: ['view', 'create'] },
  { key: 'audit', name_en: 'Audit Log', actions: ['view', 'view_audit', 'export'] },
  // AI read scopes (9592): ai_read.<scope> view = the AI may read that kind of data for this person (on top of ai.view; off for every role until an admin grants it). Row security still decides which rows.
  {
    key: 'ai_read',
    name_en: 'AI read scope',
    screens: [
      { key: 'ai_read.sites', name_en: 'AI reads: Sites' },
      { key: 'ai_read.tasks', name_en: 'AI reads: Tasks' },
      { key: 'ai_read.registers', name_en: 'AI reads: Register records' },
      { key: 'ai_read.documents', name_en: 'AI reads: Library documents' },
      { key: 'ai_read.companies', name_en: 'AI reads: Companies' },
      { key: 'ai_read.warehouse', name_en: 'AI reads: Warehouse items' },
      { key: 'ai_read.reports', name_en: 'AI reads: Reports' },
      { key: 'ai_read.dashboards', name_en: 'AI reads: Dashboards' },
    ],
    actions: ['view'],
  },
  // AI foundation (1661): ai.view = use the AI features (advisory only; off for every role until an admin grants it), ai.edit = Settings > AI.
  // P10 (Q117): views.share = (views, create) shares saved views; views.manage = (views, administer) manages other people's shared views.
  { key: 'views', name_en: 'Saved views', actions: ['create', 'administer'] },
  {
    key: 'admin',
    name_en: 'Administration',
    screens: [
      { key: 'admin.users', name_en: 'Users and roles' },
      { key: 'admin.roles', name_en: 'Roles and permission profiles' },
      { key: 'admin.groups', name_en: 'Groups' },
      { key: 'admin.delegation', name_en: 'Delegation' },
      { key: 'admin.matrix', name_en: 'Responsibility Matrix' },
      { key: 'admin.workflow', name_en: 'Workflow' },
      { key: 'admin.settings', name_en: 'Settings' },
      { key: 'admin.integrations', name_en: 'Integration' },
      { key: 'admin.security_log', name_en: 'Sign-in and security log' },
      { key: 'admin.online', name_en: 'Online now' },
      { key: 'admin.announcements', name_en: 'Announcements results' },
      { key: 'admin.secrets', name_en: 'Sealed secrets registry' },
      { key: 'admin.secret_smtp', name_en: 'Secret: SMTP / email API key' },
      { key: 'admin.secret_vapid', name_en: 'Secret: web-push VAPID key' },
      { key: 'admin.secret_mail_bounce', name_en: 'Secret: mail bounce webhook' },
      { key: 'admin.secret_ai_write', name_en: 'Secret: AI write tokens' },
      { key: 'admin.secret_mobile_push', name_en: 'Secret: mobile push keys' },
      { key: 'admin.secret_mobile_build', name_en: 'Secret: mobile build token and signing' },
      { key: 'admin.secret_integrations', name_en: 'Secret: integration connections' },
    ],
    actions: ['view', 'create', 'edit', 'delete', 'administer', 'manage_users', 'view_security_log'],
  },
  // Configuration modules the database checks on its own tables (app_can) and in the idm_* / admin_* functions.
  { key: 'users', name_en: 'Users (configuration)', actions: CONFIG },
  { key: 'assignments', name_en: 'Role assignments (configuration)', actions: CONFIG },
  { key: 'groups', name_en: 'Groups (configuration)', actions: CONFIG },
  { key: 'roles', name_en: 'Roles (configuration)', actions: CONFIG },
  { key: 'permission_profiles', name_en: 'Permission profiles (configuration)', actions: CONFIG },
  { key: 'regions', name_en: 'Regions (configuration)', actions: CONFIG },
  { key: 'workflow_versions', name_en: 'Workflow versions (configuration)', actions: ['view', 'create', 'edit', 'delete', 'administer'] },
  { key: 'task_definitions', name_en: 'Task definitions (configuration)', actions: CONFIG },
  { key: 'document_types', name_en: 'Document Library (configuration)', actions: CONFIG },
  { key: 'calendars', name_en: 'Work calendar (configuration)', actions: CONFIG },
  { key: 'sla_rules', name_en: 'SLA rules (configuration)', actions: CONFIG },
  { key: 'weights', name_en: 'Weight sets (configuration)', actions: CONFIG },
  { key: 'baseline', name_en: 'Baseline (configuration)', actions: CONFIG },
  { key: 'settings', name_en: 'Settings (configuration)', actions: CONFIG },
  { key: 'fields', name_en: 'Custom fields (configuration)', actions: CONFIG },
  { key: 'lists', name_en: 'Lists (configuration)', actions: CONFIG },
  { key: 'warehouse_items', name_en: 'Warehouse item master (configuration)', actions: CONFIG },
  { key: 'matrix', name_en: 'Matrix (configuration)', actions: CONFIG },
];

/** Every key a grant, a role default or an assignment may name: modules, then their screens. */
export const MODULE_KEYS = new Set(MODULES.flatMap((m) => [m.key, ...(m.screens ?? []).map((s) => s.key)]));
/** Keys an assignment or a role default may name: the top level of a module (the database matches on split_part(key, '.', 1)). */
export const TOP_LEVEL_KEYS = new Set(MODULES.map((m) => m.key));

type Grant = readonly [module: string, action: string];
const edit = (module: string): Grant[] => [[module, 'create'], [module, 'edit'], [module, 'delete']];
const override = (right: string): Grant[] => [[`overrides.${right}`, 'administer']];

/**
 * Delegable right -> the grants stored in delegation_grants. A grant on "X" covers the checks on "X" and "X.*"
 * (deleg_covers). "<module>.edit" means every write on the module (create, edit, delete): the idm_* functions check
 * create, edit and delete separately. The admin overrides and reassign are stored as "overrides.<right>" with the action
 * `administer`, which the engine (P1-BE-14) will check.
 */
const RIGHT_GRANTS: Record<string, Grant[]> = {
  unlock: override('unlock'),
  skip: override('skip'),
  mark_na: override('mark_na'),
  accept_without_document: override('accept_without_document'),
  accept_without_workflow: override('accept_without_workflow'),
  reopen: override('reopen'),
  edit_date: override('edit_date'),
  reassign: override('reassign'),
  'users.edit': edit('users'),
  // Turn two-factor on or off for a user, or reset it (idm_set_two_factor, idm_reset_two_factor check users.administer). Stored as that one grant.
  'users.two_factor': [['users', 'administer']],
  'assignments.edit': edit('assignments'),
  'groups.edit': edit('groups'),
  'matrix.edit': edit('matrix'),
  'roles.edit': edit('roles'),
  'profiles.edit': edit('permission_profiles'),
  'settings.edit': ['settings', 'sla_rules', 'weights', 'calendars', 'baseline'].flatMap(edit),
  // 0.15.9929 (9781): view-only delegates of the Integration screen and of Settings. The ERP spec ships
  // admin.integrations as a delegable screen so ERP operation can be delegated without full settings admin;
  // the two view rights are the exact audiences the 9781 checks need. Each is one view grant, so a holder
  // reads only its own screen through the existing view doors and writes nothing.
  'integrations.view': [['admin.integrations', 'view']],
  // 12702 (03 + AUTO-01): delegable operation of the unified suppression list and the
  // connector self-healing board without full settings admin. Edit on the integrations
  // screen is exactly what the 12702 doors check beside admin.settings.
  'integrations.edit': [['admin.integrations', 'view'], ['admin.integrations', 'edit']],
  'settings.view': [['admin.settings', 'view']],
  'documents.edit': edit('document_types'),
  'templates.edit': edit('templates'),
  'fields.edit': ['fields', 'lists'].flatMap(edit),
  'workflow.edit': [...['workflow_versions'].flatMap((m) => [[m, 'create'], [m, 'edit']] as Grant[]), ...edit('task_definitions')],
  // publish and migrate are both checked as workflow_versions.administer by the admin_* functions (migration 0009), so they are stored alike.
  'workflow.publish': [['workflow_versions', 'administer']],
  'workflow.migrate': [['workflow_versions', 'administer']],
  'warehouse.items.edit': edit('warehouse_items'),
  // P10 (Q117): share saved views with others (sv_share_scope), and manage everyone's shared views (sv_is_manager).
  'views.share': [['views', 'create']],
  'views.manage': [['views', 'administer']],
  // 2020: ai.write = (ai, create), may ask the AI to propose a write (default: no role). The settings stay ai.edit.
  'ai.write': [['ai', 'create']],
  // 10000 (R1-1, m-42): the Report Center actions. Each is its own right: scheduling is held by whoever may read the
  // report (their own schedules only, checked again at every run); sharing is a named grant, never every reader;
  // alerts belong to the schedule owner; contact notices need the company-contacts key ON; configure is the System
  // Admin or a full settings delegate (the reports.config door checks it).
  'reports.schedule': [['reports', 'schedule']],
  'reports.share': [['reports', 'share']],
  'reports.alert': [['reports', 'alert']],
  'reports.notify_contacts': [['reports', 'notify_contacts']],
  'reports.configure': [['reports', 'configure']],
  // Library organisation and definition templates are consumers of the one definition store (saved_views);
  // their manage gates are named rights here so they can be granted, not only held by saved-view managers.
  'reports.edit': [['reports', 'edit']],
  'reports.manage_folders': [['reports', 'manage_folders']],
  'reports.manage_templates': [['reports', 'manage_templates']],
};

export const DELEGABLE_RIGHTS = Object.keys(RIGHT_GRANTS);

/**
 * Rights a stored set of grants stands for. A right is present when its main grant (the `edit` or `administer` one) is, so a
 * delegation written by hand (for example only users.edit) still shows its right. workflow.publish and workflow.migrate share
 * their main grant and are therefore reported together.
 */
export function rightsFromGrants(grants: { module_key: string; action: string }[]): string[] {
  const have = new Set(grants.map((g) => `${g.module_key}\u0000${g.action}`));
  return DELEGABLE_RIGHTS.filter((r) => {
    const g = RIGHT_GRANTS[r]!;
    const main = g.find(([, a]) => a === 'edit' || a === 'administer') ?? (g.length === 1 ? g[0] : undefined); // views.share is one create grant
    return main !== undefined && have.has(`${main[0]}\u0000${main[1]}`);
  });
}

/** The grants of a list of rights, without duplicates. */
export function grantsFromRights(rights: string[]): { module: string; action: string }[] {
  const seen = new Map<string, { module: string; action: string }>();
  for (const r of rights) for (const [module, action] of RIGHT_GRANTS[r] ?? []) seen.set(`${module}\u0000${action}`, { module, action });
  return [...seen.values()];
}
