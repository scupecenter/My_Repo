/**
 * Settings bundle translation and the PMO settings index.
 *
 * The single catalogue is the settings registry (migrations 9639/9640): each key declares its editor section,
 * default, scopes, validation and consumers there, and GET /settings/engine/defaults carries the declared section
 * on every row, so the Changed dots and where-used are generated from the registry. No key-to-section catalogue is
 * kept here; a new key is declared in the registry with its screen, never added to a list in code.
 *
 * What remains here is not a settings catalogue: BUNDLE_AUDIT_KEYS translates the bundle catalogue entries
 * (settingsBundle.ts) to the audit key each entry writes, so a bundle entry can be matched to its registry row;
 * a null audit key means the entry's audit key is not verified yet and it stays out of the dots until its owning
 * change verifies it. The test fails if a bundle entry is missing here.
 */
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
  'grid-power-order-warnings': null,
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
  'grid-power-order-warnings': 'audit key not verified against a door function',
  'documents-qc': 'audit key not verified against a door function',
};

/**
 * P2-3: the PMO settings, as registry/index entries only — the full content search ships later (ر-1, S2-7). The PMO
 * setting pages land with the PMO column, so no audit key is claimed here and no route is linked: the entry carries the
 * content, the description and the synonyms the search will use, and the audit key is verified when the page lands.
 * The test exempts these entries until their pages land.
 */
interface PmoSettingIndexEntry {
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
