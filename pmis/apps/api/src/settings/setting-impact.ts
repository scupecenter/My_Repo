/**
 * C2-7: the source-binding contract for live values, impact text and "where used" (combined proposal v2).
 *
 * Every live value on a settings group card is bound to one source — a door or a query named here — so no card
 * shows a value without a documented source. The impact text of a high-impact row lives with the setting's
 * definition (this registry), never as free text in the UI, and is partly derived from the same impact map as
 * "where used". The first coverage is the high-impact rows first (notification policy, identity, operational
 * limits, retention), then the rest; a binding whose source is not pinned yet is listed with its source and a
 * null value, never with an invented number.
 */
export type GroupValueKind =
  | 'expiry_registers'
  | 'retention_days'
  | 'ui_sections'
  | 'registers_enabled'
  | 'active_users'
  | 'settings_keys'
  | 'identity_brand'
  | 'mail_kinds'
  | 'sla_rule_sets'
  | 'workflow_versions'
  | 'document_types';

export interface GroupValueBinding {
  /** The door or query the value is read from (a function name or a table). */
  source: string;
  /** How the value is derived from the source. */
  derives: string;
  kind: GroupValueKind;
}

/** One binding per settings tab (the keys of SETTINGS_TABS on the web). */
export const GROUP_VALUE_BINDINGS: Readonly<Record<string, GroupValueBinding>> = {
  sla: { source: 'sla_rule_sets (table)', derives: 'total rule sets, and how many are published (published_by is not null)', kind: 'sla_rule_sets' },
  workflow: { source: 'workflow_versions_json()', derives: 'the number of workflow versions', kind: 'workflow_versions' },
  registers: { source: 'register_definitions (table)', derives: 'enabled registers the caller may view', kind: 'registers_enabled' },
  documents: { source: 'document_types (table)', derives: 'document types, and how many need review', kind: 'document_types' },
  data: { source: 'settings + settings_scoped (tables)', derives: 'global settings keys, and scoped rows', kind: 'settings_keys' },
  mail: { source: 'mail_policy_json()', derives: 'whether mail is on, and enabled mail kinds', kind: 'mail_kinds' },
  alerts: { source: 'expiry_radar_json()', derives: 'expiry sources switched on, of all sources', kind: 'expiry_registers' },
  security: { source: 'log_retention_json()', derives: 'security log days kept (floor 365)', kind: 'retention_days' },
  screens: { source: 'ui_features_json()', derives: 'interface feature sections configured', kind: 'ui_sections' },
  access: { source: 'users (table)', derives: 'active users', kind: 'active_users' },
  identity: { source: 'ui_identity_state()', derives: 'the default brand', kind: 'identity_brand' },
};

export interface SettingImpact {
  /** What changes when this setting changes. */
  en: string;
  ar: string;
  /** What it affects (the "where used" in one line). */
  affects_en: string;
  affects_ar: string;
  /** When the change takes effect. */
  effective_en: string;
  effective_ar: string;
  /** The section the row lives in (tab/section, as in SETTINGS_TABS). */
  section: string;
}

/** Impact text for the high-impact rows first (notification policy, identity, operational limits, retention). */
export const SETTING_IMPACTS: Readonly<Record<string, SettingImpact>> = {
  'alerts/policy': {
    en: 'Changing who is notified, and how, for an event kind changes every future notice of that kind.',
    ar: 'تغيير من يُبلَّغ وكيف لكل نوع حدث يغيّر كل إشعار مستقبلي من ذلك النوع.',
    affects_en: 'Notification policy → in-app, mail and push notices for every event kind.',
    affects_ar: 'سياسة التنبيهات ← إشعارات داخل التطبيق والبريد والدفع لكل نوع حدث.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'alerts/policy',
  },
  identity: {
    en: 'The workspace name, logo and design change everywhere: every screen, the sign-in page and the browser tab.',
    ar: 'اسم مساحة العمل وشعارها وتصميمها يتغير في كل مكان: كل الشاشات وصفحة تسجيل الدخول وتبويب المتصفح.',
    affects_en: 'Identity → every screen, the sign-in page and the browser tab.',
    affects_ar: 'الهوية ← كل الشاشات وصفحة تسجيل الدخول وتبويب المتصفح.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'identity',
  },
  'security/limits': {
    en: 'An operational limit changes what screens and jobs accept: imports, sessions, step-up waits and row counts.',
    ar: 'حد تشغيلي يغيّر ما تقبله الشاشات والمهام: الاستيراد والجلسات وانتظار التحقق الإضافي وعدد الصفوف.',
    affects_en: 'Operational limits → screens, jobs, imports and sessions.',
    affects_ar: 'الحدود التشغيلية ← الشاشات والمهام والاستيراد والجلسات.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'security/limits',
  },
  'security/retention': {
    en: 'Shortening how long logs are kept means older entries disappear at the next purge; the audit log itself is never purged.',
    ar: 'تقصير مدة حفظ السجلات يعني اختفاء القيود الأقدم عند التنظيف التالي؛ وسجل التدقيق نفسه لا يُمسح أبدًا.',
    affects_en: 'Retention → system log and security log visibility.',
    affects_ar: 'الاحتفاظ ← رؤية سجل النظام وسجل الأمان.',
    effective_en: 'At the next purge run.',
    effective_ar: 'عند تشغيل التنظيف التالي.',
    section: 'security/retention',
  },
  'alerts/expiry': {
    en: 'A lead time or recipient change moves or re-addresses every future expiry notice of that source.',
    ar: 'تغيير مدة التنبيه أو المستلمين يغيّر موعد كل إشعار انتهاء مستقبلي من ذلك المصدر أو وجهته.',
    affects_en: 'Expiry radar → expiry notices per source.',
    affects_ar: 'رادار الانتهاء ← إشعارات الانتهاء لكل مصدر.',
    effective_en: 'Immediately on save; already-sent notices do not change.',
    effective_ar: 'يسري فور الحفظ؛ والإشعارات المرسلة لا تتغير.',
    section: 'alerts/expiry',
  },
  'data/reset': {
    en: 'Clearing test data removes it for everyone and cannot be undone; a backup is required first.',
    ar: 'مسح بيانات التجربة يزيلها للجميع ولا يمكن التراجع عنه؛ ويلزم نسخة احتياطية أولًا.',
    affects_en: 'Data reset → all test data.',
    affects_ar: 'إعادة تعيين البيانات ← كل بيانات التجربة.',
    effective_en: 'When the reset run finishes.',
    effective_ar: 'عند انتهاء تشغيل إعادة التعيين.',
    section: 'data/reset',
  },
  'security/signinblock': {
    en: 'Pausing sign-in stops everyone except System Admins from signing in, for example during an incident.',
    ar: 'إيقاف تسجيل الدخول يمنع الجميع باستثناء مديري النظام من تسجيل الدخول، مثلًا أثناء حادث.',
    affects_en: 'Sign-in block → every sign-in.',
    affects_ar: 'إيقاف تسجيل الدخول ← كل عمليات تسجيل الدخول.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'security/signinblock',
  },
  'alerts/mail': {
    en: 'A mail kind switched off stops that mail for everyone; the wording change applies to the next mail sent.',
    ar: 'نوع بريد موقوف يوقف ذلك البريد للجميع؛ وتغيير الصياغة يسري على البريد التالي المرسل.',
    affects_en: 'Mail kinds → every mail the system sends.',
    affects_ar: 'أنواع البريد ← كل بريد يرسله النظام.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'alerts/mail',
  },
  'security/dlp': {
    en: 'The months of history the data-leak rules cover change what exports and downloads are checked.',
    ar: 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات تغيّر ما يُفحص من التصدير والتنزيل.',
    affects_en: 'Data-leak rules → exports and downloads.',
    affects_ar: 'قواعد منع تسرب البيانات ← التصدير والتنزيل.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'security/dlp',
  },
  'screens/dashboard': {
    en: 'A dashboard target or card change reshapes what every dashboard reader sees.',
    ar: 'تغيير مستهدف أو بطاقة في لوحة المعلومات يعيد تشكيل ما يراه كل قارئ للوحة.',
    affects_en: 'Dashboard settings → the dashboard.',
    affects_ar: 'إعدادات لوحة المعلومات ← لوحة المعلومات.',
    effective_en: 'Immediately on save.',
    effective_ar: 'يسري فور الحفظ.',
    section: 'screens/dashboard',
  },
};

export interface PmoWhereUsedEntry {
  /** The gates the setting feeds, as labels (the PMO group binds them to real gates). */
  gates: { key: string; en: string; ar: string }[];
  /** The projects it affects are resolved live from the scoped layers; this note says how. */
  projects_note_en: string;
  projects_note_ar: string;
}

/**
 * "Where used" for each PMO setting (first coverage: PMO type, EVM thresholds, gate policy). Projects are
 * resolved live from the scoped layers (migration 9152: portfolio ← project); gates are the declared list here.
 */
export const PMO_WHERE_USED: Readonly<Record<string, PmoWhereUsedEntry>> = {
  'pmo.type': {
    gates: [
      { key: 'portfolio_board', en: 'Portfolio board', ar: 'لوحة المحفظة' },
      { key: 'stage_gate', en: 'Stage gates', ar: 'بوابات المراحل' },
    ],
    projects_note_en: 'Every project inherits the portfolio PMO type unless it overrides it.',
    projects_note_ar: 'كل مشروع يرث نوع PMO للمحفظة ما لم يتجاوزه.',
  },
  'pmo.evm.warning_threshold': {
    gates: [{ key: 'evm_gate', en: 'EVM gate', ar: 'بوابة القيمة المكتسبة' }],
    projects_note_en: 'Each project shows the portfolio threshold unless it overrides it.',
    projects_note_ar: 'كل مشروع يعرض عتبة المحفظة ما لم يتجاوزه.',
  },
  'pmo.evm.critical_threshold': {
    gates: [{ key: 'evm_gate', en: 'EVM gate', ar: 'بوابة القيمة المكتسبة' }],
    projects_note_en: 'Each project shows the portfolio threshold unless it overrides it.',
    projects_note_ar: 'كل مشروع يعرض عتبة المحفظة ما لم يتجاوزه.',
  },
  'pmo.gate_policy': {
    gates: [
      { key: 'stage_gate', en: 'Stage gates', ar: 'بوابات المراحل' },
      { key: 'benefits_gate', en: 'Benefits gate', ar: 'بوابة المنافع' },
      { key: 'risk_gate', en: 'Risk gate', ar: 'بوابة المخاطر' },
    ],
    projects_note_en: 'Each project follows the portfolio gate policy unless it overrides it.',
    projects_note_ar: 'كل مشروع يتبع سياسة بوابات المحفظة ما لم يتجاوزه.',
  },
};

/** The impact text of a setting key, or undefined when the row is not high-impact. */
export function getSettingImpact(key: string): SettingImpact | undefined {
  return SETTING_IMPACTS[key];
}

/** The "where used" entry of a PMO setting key, or undefined when the key is not a PMO setting. */
export function getPmoWhereUsed(key: string): PmoWhereUsedEntry | undefined {
  return PMO_WHERE_USED[key];
}

/** The group-value binding of a settings tab, or undefined when the tab has none. */
export function getGroupValueBinding(tab: string): GroupValueBinding | undefined {
  return GROUP_VALUE_BINDINGS[tab];
}

/** Every tab must have a binding: a card never shows a value without a documented source. */
export function assertBindingsComplete(tabs: readonly string[]): void {
  const missing = tabs.filter((t) => !GROUP_VALUE_BINDINGS[t]);
  if (missing.length) throw new Error(`Settings tabs without a live-value binding: ${missing.join(', ')}`);
}
