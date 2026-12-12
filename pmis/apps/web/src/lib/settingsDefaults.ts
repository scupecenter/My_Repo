/**
 * Fallback snapshot of key-to-section mapping (migration 10181, contract 0.15.10181; must-have م-5).
 *
 * The single catalogue is the settings registry (migrations 9639/9640): each key declares its editor section,
 * default, scopes, validation and consumers there, and GET /settings/defaults carries the declared section on
 * every row. This snapshot is only the fallback for rows read before the registry lands; a new key is declared
 * in the registry with its screen, never added here.
 *
 * SECTION_KEYS maps each audit key (entity_id of an audit_log row with entity_type 'setting', verified against the
 * door functions in db/sql — see the key list in the PR body) to the Settings section it lives in ('tab/section', or
 * the tab alone when the setting belongs to a tab with no sections). GET /settings/defaults returns the keys that
 * changed; the Changed dot is shown only for a mapped key — a key with no mapping gets no dot, never a wrong one (م-4).
 *
 * Keys whose section could not be verified against a door function are NOT guessed: they sit in EXCLUDED_KEYS with the
 * reason, and the test in settingsDefaults.test.ts fails if a bundle entry or a section is neither mapped nor excluded.
 * When a later PR verifies one of those keys, it moves the key into SECTION_KEYS and drops the exclusion.
 */
export const SECTION_KEYS: Readonly<Record<string, string>> = {
  'access_request.texts': 'alerts/access-requests',
  'calendar.engine': 'sla/calendar',
  'calendar.tentative_reminder_days': 'sla/calendar',
  'capacity.plan': 'screens/capacity',
  'comments.threads': 'alerts/threads',
  'contractors.performance': 'registers/contractors',
  'daily_plan.settings': 'screens/daily-plan',
  'dashboard.curve_source': 'screens/dashboard',
  'dashboard.custom_widgets': 'screens/dashboard',
  'dashboard.finance_readers': 'screens/dashboard',
  'dashboard.flow': 'screens/dashboard',
  'dashboard.forecast_method': 'screens/dashboard',
  'dashboard.forecast_window_weeks': 'screens/dashboard',
  'dashboard.goals': 'screens/goals',
  'dashboard.health_bands': 'screens/dashboard',
  'dashboard.progress_rag': 'screens/dashboard',
  'dashboard.settings': 'screens/dashboard',
  'dashboard.snapshot_weekday': 'screens/dashboard',
  'dashboard.tab_activities': 'screens/dashboard',
  'dashboard.target_policy': 'screens/dashboard',
  'data_quality.report': 'data/quality',
  dlp: 'security/dlp',
  'documents.ocr_enabled': 'documents/search',
  'expiry.radar': 'alerts/expiry',
  'export.unattended': 'data/export',
  'field.forms': 'screens/field-forms',
  'files.limits': 'data/file-limits',
  'finance.budgets': 'screens/finance-hub',
  'imports.duplicate_rows': 'data/imports',
  'imports.match': 'data/imports',
  'imports.merge': 'data/imports',
  'imports.upload_policy': 'data/imports',
  'integrations.bi_feed': 'data/bi',
  'integrations.outbound_enabled': 'alerts/outbound',
  'kanban.wip_limits': 'workflow/board',
  'mail.email_in': 'alerts/inbound',
  'mail.notification_kinds': 'alerts/mail',
  'mail.policy': 'alerts/mail',
  'media.gallery': 'documents/media',
  'media.geotag': 'documents/media',
  'nav.layout': 'screens/interface',
  'notifications.escalation': 'alerts/rules',
  'notifications.module': 'alerts/overview',
  'notifications.policy': 'alerts/policy',
  'ops.limits': 'workflow/advanced-ops',
  'pm.schedules': 'screens/pm-schedules',
  'progress.partial_credit': 'screens/dashboard',
  'recycle_bin.settings': 'registers/recycle',
  'registers.ready_notify': 'registers/ready',
  scope_flags: 'sla/scope-flags',
  'security.api_tokens': 'security/tokens',
  'security.download_locks': 'security/locks',
  'security.guest_access': 'security/guests',
  'security.locks': 'security/locks',
  'security.passkeys': 'security/passkeys',
  'security.settings_roles': 'security/pages',
  'security.signin_block': 'security/signinblock',
  'security.support_access': 'security/support',
  'security.view_log': 'security/viewlog',
  'table.display': 'screens/tables',
  'tasks.idle_alert': 'workflow/idle',
  'templates.change_notice': 'data/imports',
  'ui.features': 'screens/interface',
  'ui.identity': 'identity',
  'ui.login_page': 'screens/login',
  'ui.product_name': 'identity',
  'ui.training_mode': 'data/training',
  'weather.config': 'screens/weather',
  'wiki.pages': 'documents/pages',
};

/** Audit keys whose Settings section could not be verified against a door function: no dot, never a wrong one. */
export const EXCLUDED_KEYS: Readonly<Record<string, string>> = {
  'documents.marks': 'section not verified against a door function',
  external_party_type_map: 'section not verified against a door function',
  forms_pac_qty_source: 'section not verified against a door function',
  job_registry: 'section not verified against a door function',
  register_link_fills: 'section not verified against a door function',
  register_links: 'section not verified against a door function',
  register_task_sources: 'section not verified against a door function',
  'registers.structure_change': 'section not verified against a door function',
  'warranty.default_months': 'section not verified against a door function',
};

/**
 * The bundle catalogue (settingsBundle.ts) translated to audit keys. A null audit key means the bundle setting's audit
 * key is not verified yet — the setting stays out of the dots until its owning PR verifies it. The test fails if a
 * bundle entry is missing here.
 */
export const BUNDLE_AUDIT_KEYS: Readonly<Record<string, string | null>> = {
  'notification-policy': 'notifications.policy',
  'mail-policy': 'mail.policy',
  'mail-notification-kinds': 'mail.notification_kinds',
  imports: null,
  'imports-upload-policy': 'imports.upload_policy',
  'duplicate-rows': 'imports.duplicate_rows',
  'template-change-notice': 'templates.change_notice',
  'derive-rules': null,
  'contractor-rules': null,
  'company-document-types': null,
  'company-onboarding-items': null,
  'contractor-performance': 'contractors.performance',
  'gecol-order-warnings': null,
  'idle-task-alert': 'tasks.idle_alert',
  'kanban-wip': 'kanban.wip_limits',
  'daily-plan': 'daily_plan.settings',
  'ui-features': 'ui.features',
  goals: 'dashboard.goals',
  'partial-credit': 'progress.partial_credit',
  'login-page': 'ui.login_page',
  'training-mode': 'ui.training_mode',
  'data-quality': 'data_quality.report',
  'documents-qc': null,
};

/** Why a bundle entry has no verified audit key yet (same keys as the null entries above). */
export const BUNDLE_EXCLUDED_REASONS: Readonly<Record<string, string>> = {
  imports: 'audit key not verified — the imports document has no verified audit key yet',
  'derive-rules': 'audit key not verified against a door function',
  'contractor-rules': 'audit key not verified against a door function',
  'company-document-types': 'audit key not verified against a door function',
  'company-onboarding-items': 'audit key not verified against a door function',
  'gecol-order-warnings': 'audit key not verified against a door function',
  'documents-qc': 'audit key not verified against a door function',
};

/**
 * Sections with no mapped key: row-based settings (rule sets, lists, columns) have no single audit key, pages like the
 * bundle and the change log are not settings of their own, and the scoped section is excluded from dots by م-4
 * (scoped settings are not covered by the defaults reader). The test fails if a section is neither mapped nor listed here.
 */
export const EXCLUDED_SECTIONS: Readonly<Record<string, string>> = {
  'sla/rules': 'row-based (SLA rule sets have no single audit key)',
  'sla/weights': 'row-based (weight sets have no single audit key)',
  'workflow/editor': 'no single audit key — the workflow editor is row-based',
  'workflow/columns': 'no single audit key verified',
  'workflow/sequence': 'no single audit key verified',
  'workflow/freeze': 'no single audit key verified',
  'workflow/coverage': 'no single audit key verified',
  'workflow/simulate': 'no single audit key verified',
  'workflow/levels': 'no single audit key verified',
  'registers/columns': 'row-based (register columns have no single audit key)',
  'registers/custom': 'no single audit key verified',
  'registers/intake': 'no single audit key verified',
  'registers/lists': 'row-based (lists have no single audit key)',
  'registers/warehouse-lots': 'no single audit key verified',
  'registers/gecol': 'no single audit key verified',
  'registers/derive': 'audit key not verified against a door function',
  'registers/team-scope': 'no single audit key verified',
  'registers/issue-map': 'no single audit key verified',
  'registers/acceptance': 'no single audit key verified',
  'documents/types': 'audit key not verified against a door function',
  'documents/forms': 'no single audit key verified',
  'documents/archive': 'no single audit key verified',
  'documents/numbering': 'no single audit key verified',
  'data/start': 'no single audit key verified',
  'data/mapping': 'no single audit key verified',
  'data/historical': 'no single audit key verified',
  'data/counts': 'no single audit key verified',
  'data/bundle': 'the bundle page itself is not a setting',
  'data/structure': 'no single audit key verified',
  'data/reset': 'no single audit key verified',
  'data/health': 'no single audit key verified',
  'data/changes': 'the change log itself is not a setting',
  'data/scoped': 'scoped settings are excluded from Changed dots (م-4)',
  'data/schedules': 'no single audit key verified',
  'data/values': 'no single audit key verified',
  'mail/mailbox': 'no single audit key verified',
  'mail/module': 'no single audit key verified',
  'mail/shared': 'no single audit key verified',
  'alerts/automation': 'no single audit key verified',
  'alerts/triggers': 'no single audit key verified',
  'alerts/push': 'no single audit key verified',
  'security/staff': 'no single audit key verified',
  'security/retention': 'audit key not verified against a door function',
  'security/limits': 'no single audit key verified',
  'security/alerts': 'no single audit key verified',
  'security/newdevice': 'no single audit key verified',
  'security/explain': 'no single audit key verified',
  'security/review': 'no single audit key verified',
  'security/emailin': 'no single audit key verified',
  'screens/records': 'no single audit key verified',
  'screens/motion': 'no single audit key verified',
  'screens/time-tracking': 'no single audit key verified',
  'screens/data-hub': 'no single audit key verified',
  'screens/field-mode': 'no single audit key verified',
  'screens/map': 'no single audit key verified',
  'screens/marketplace-approvals': 'no single audit key verified',
  access: 'the Access tab lists people screens, not settings',
};

/**
 * P2-3: the PMO settings, as registry/index entries only — the full content search ships later (ر-1, S2-7). The PMO
 * setting pages land with the PMO column, so no audit key is claimed here and no route is linked: the entry carries the
 * content, the description and the synonyms the search will use, and the audit key is verified when the page lands.
 * The test exempts these entries until their pages land.
 */
export interface PmoSettingIndexEntry {
  id: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  synonymsEn: string[];
  synonymsAr: string[];
  /** The PMO group of the new sidebar (S2-4); the route is set when the page lands. */
  group: 'pmo';
  auditKey: null;
  reason: string;
}

export const PMO_SETTINGS_INDEX: readonly PmoSettingIndexEntry[] = [
  {
    id: 'pmo-type', titleEn: 'PMO type', titleAr: 'نوع مكتب إدارة المشاريع',
    descriptionEn: 'The type of the project management office: supportive, controlling, directive or strategic. It changes the governance of every project.',
    descriptionAr: 'نوع مكتب إدارة المشاريع: داعم أو ضابط أو موجّه أو استراتيجي. يغيّر حوكمة كل المشاريع.',
    synonymsEn: ['pmo', 'pmo type', 'governance', 'office type'], synonymsAr: ['مكتب إدارة المشاريع', 'نوع المكتب', 'الحوكمة'],
    group: 'pmo', auditKey: null, reason: 'PMO setting page not landed; audit key verified when the page lands (PMO column)',
  },
  {
    id: 'pmo-evm-thresholds', titleEn: 'EVM thresholds', titleAr: 'عتبات القيمة المكتسبة',
    descriptionEn: 'The earned-value thresholds (schedule and cost variance) and the health ranges that mark a portfolio, programme or project at risk.',
    descriptionAr: 'عتبات القيمة المكتسبة (انحراف الجدول والتكلفة) ونطاقات الصحة التي تعتبر المحفظة أو البرنامج أو المشروع في خطر.',
    synonymsEn: ['evm', 'earned value', 'spi', 'cpi', 'thresholds', 'variance'], synonymsAr: ['القيمة المكتسبة', 'العتبات', 'الانحراف', 'الصحة'],
    group: 'pmo', auditKey: null, reason: 'PMO setting page not landed; audit key verified when the page lands (PMO column)',
  },
  {
    id: 'pmo-gates', titleEn: 'Gate settings', titleAr: 'إعدادات البوابات',
    descriptionEn: 'The gate policy: which gates a project passes, who decides each gate, and what a gate decision requires.',
    descriptionAr: 'سياسة البوابات: البوابات التي يمر بها المشروع، ومن يقرر كل بوابة، وما الذي يتطلبه قرار البوابة.',
    synonymsEn: ['gate', 'gates', 'stage gate', 'gate policy'], synonymsAr: ['البوابات', 'بوابة', 'سياسة البوابات'],
    group: 'pmo', auditKey: null, reason: 'PMO setting page not landed; audit key verified when the page lands (PMO column)',
  },
  {
    id: 'pmo-benefits', titleEn: 'Benefits settings', titleAr: 'إعدادات المنافع',
    descriptionEn: 'The benefits settings: how benefits are tracked, reviewed and reported for the portfolio.',
    descriptionAr: 'إعدادات المنافع: كيف تُتتبع المنافع وتُراجع وتُبلَّغ للمحفظة.',
    synonymsEn: ['benefits', 'benefit review', 'value'], synonymsAr: ['المنافع', 'مراجعة المنافع', 'القيمة'],
    group: 'pmo', auditKey: null, reason: 'PMO setting page not landed; audit key verified when the page lands (PMO column)',
  },
  {
    id: 'pmo-risks', titleEn: 'Risks settings', titleAr: 'إعدادات المخاطر',
    descriptionEn: 'The risks settings: how portfolio risks are scored, escalated and reported.',
    descriptionAr: 'إعدادات المخاطر: كيف تُقيَّم مخاطر المحفظة وتُصعَّد وتُبلَّغ.',
    synonymsEn: ['risks', 'risk', 'escalation'], synonymsAr: ['المخاطر', 'خطر', 'التصعيد'],
    group: 'pmo', auditKey: null, reason: 'PMO setting page not landed; audit key verified when the page lands (PMO column)',
  },
];
