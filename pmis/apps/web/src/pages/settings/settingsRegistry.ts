import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { isSettingKey } from './settingsDeepLink';

/**
 * The central registry of setting keys (C2-2: the search index is derived from this
 * file, never written by hand twice). One entry per individual setting key: its
 * section, its scope, its title and description in both languages, its synonyms in
 * both languages, and its shipped default.
 *
 * Sources, all read from main: the shipped defaults of the notification policy are
 * the computed view of `notif_policy_view(NULL)` (migration 0145); the idle alert
 * seed is `{"enabled": true}` with the working days of `dashboard.settings`
 * (stale_idle_days 2, migration 0113); the system-values defaults are
 * `system_values_catalogue()` (migration 2785); the holiday-import default is
 * "reject" (Q602, migration 0145); the carry-over default is off (0.15.6021); the
 * notifications module switch is off by default (ENG-24); the DLP months are CW 3
 * and TE 12 (migration 0145); the PMO type starts in Controlling (all four types
 * hold all features and all settings). A `defaultValue` of null means the shipped
 * default is not stated in the code read: for `dashboard.goals` the screen shows
 * its saved values, and for the `pmo.*` keys the default is defined with the PMO
 * group (P2-3 in S2-5) — the entry is searchable now, the default lands with it.
 *
 * The server search (`settings_search`, migration 10341) carries the same entries
 * in SQL. The two lists must hold the same keys: the API test
 * `test/settings-search.test.ts` fails when they differ.
 */
export type SettingsRegistryScope = 'general' | 'pmo' | 'personal';

export interface SettingsRegistryEntry {
  /** The stable key, the same key the audit log and the deep link use. */
  key: string;
  /** The tab of `SETTINGS_TABS` the setting lives in (`pmo` for PMO settings). */
  group: string;
  /** The section of that tab (`type`, `evm`, `gates`, `benefits`, `risks` for PMO). */
  section: string;
  scope: SettingsRegistryScope;
  /** True when the section is system-admin-only in `SETTINGS_TABS`. */
  adminOnly: boolean;
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  synonymsEn: string[];
  synonymsAr: string[];
  /** The shipped default (`null` when it is not stated in the code read, see above). */
  defaultValue: unknown;
}

export const SETTINGS_REGISTRY: readonly SettingsRegistryEntry[] = [
  {
    key: 'notifications.policy',
    group: 'alerts',
    section: 'policy',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Notification policy',
    titleAr: 'سياسة التنبيهات',
    descEn: 'Who is notified and how (in the app, mail, push) for each kind of event.',
    descAr: 'من يُبلَّغ وكيف (في التطبيق أو البريد أو الدفع) لكل نوع حدث.',
    synonymsEn: ['notification', 'notifications', 'alert', 'alerts', 'channel', 'channels', 'digest', 'email', 'mail', 'recipient', 'recipients', 'timezone', 'threshold', 'thresholds', 'policy'],
    synonymsAr: ['تنبيه', 'تنبيهات', 'إشعار', 'إشعارات', 'قناة', 'قنوات', 'بريد', 'مستلم', 'مستلمون', 'منطقة زمنية', 'عتبة', 'عتبات', 'سياسة'],
    defaultValue: { enabled: true, timezone: 'Africa/Tripoli', digest_hour: 8, thresholds: { approval_remind_hours: 48, approval_escalate_days: 5, sla_warning_days_before_max: 2, rate_cap_per_hour: 50, retention_days: 180 } },
  },
  {
    key: 'notifications.module',
    group: 'alerts',
    section: 'policy',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Notifications switch',
    titleAr: 'مفتاح الإشعارات',
    descEn: 'The switch that turns all notifications on or off for everyone.',
    descAr: 'مفتاح تشغيل كل الإشعارات أو إيقافها للجميع.',
    synonymsEn: ['module', 'switch', 'notifications', 'on', 'off', 'enable', 'disable'],
    synonymsAr: ['مفتاح', 'تشغيل', 'إيقاف', 'إشعارات', 'وحدة'],
    defaultValue: { enabled: false },
  },
  {
    key: 'tasks.idle_alert',
    group: 'workflow',
    section: 'idle',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Idle-task alert',
    titleAr: 'تنبيه المهمة الخاملة',
    descEn: 'The idle-task alert sent to owners and shown on My Work.',
    descAr: 'تنبيه المهمة الخاملة المرسل للمسؤولين والظاهر في عملي.',
    synonymsEn: ['idle', 'stale', 'task', 'tasks', 'alert', 'working', 'days'],
    synonymsAr: ['خاملة', 'مهمة', 'مهام', 'تنبيه', 'أيام', 'عمل'],
    defaultValue: { enabled: true, working_days: 2 },
  },
  {
    key: 'dashboard.settings',
    group: 'screens',
    section: 'dashboard',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Dashboard settings',
    titleAr: 'إعدادات لوحة المعلومات',
    descEn: 'The dashboard: targets, KPI colours, the cards of each tab and their order, health bands, custom metrics.',
    descAr: 'لوحة المعلومات: المستهدفات وألوان المؤشرات وبطاقات كل تبويب وترتيبها وحدود الصحة والمؤشرات المخصصة.',
    synonymsEn: ['dashboard', 'stale', 'idle', 'days', 'target', 'targets', 'kpi', 'cards'],
    synonymsAr: ['لوحة', 'معلومات', 'هدف', 'مستهدف', 'مؤشر', 'بطاقة'],
    defaultValue: { stale_idle_days: 2 },
  },
  {
    key: 'dashboard.goals',
    group: 'screens',
    section: 'goals',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Goals settings',
    titleAr: 'إعدادات الأهداف',
    descEn: 'The goals and targets shown in the goals progress card.',
    descAr: 'الأهداف والمستهدفات في بطاقة تقدم الأهداف.',
    synonymsEn: ['goals', 'goal', 'target', 'targets', 'progress'],
    synonymsAr: ['هدف', 'أهداف', 'تقدم', 'مستهدف'],
    defaultValue: null,
  },
  {
    key: 'ui.features',
    group: 'screens',
    section: 'interface',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Interface features',
    titleAr: 'ميزات الواجهة',
    descEn: 'The initials avatar in the top bar and lists, and the New badges beside features.',
    descAr: 'صورة الأحرف الأولى في الشريط العلوي والقوائم وشارات جديد بجانب الميزات.',
    synonymsEn: ['interface', 'avatar', 'avatars', 'badge', 'new', 'features', 'display'],
    synonymsAr: ['واجهة', 'صورة', 'شارة', 'جديد', 'ميزات', 'عرض'],
    defaultValue: UI_FEATURES_SEED,
  },
  {
    key: 'dlp.months.cw',
    group: 'security',
    section: 'dlp',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Defects liability months (CW)',
    titleAr: 'أشهر ضمان العيوب (CW)',
    descEn: 'The months of history covered by the data-leak rules on exports and downloads.',
    descAr: 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات في التصدير والتنزيل.',
    synonymsEn: ['dlp', 'defects', 'liability', 'months', 'warranty'],
    synonymsAr: ['ضمان', 'عيوب', 'أشهر', 'فترة'],
    defaultValue: 3,
  },
  {
    key: 'dlp.months.te',
    group: 'security',
    section: 'dlp',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Defects liability months (TE)',
    titleAr: 'أشهر ضمان العيوب (TE)',
    descEn: 'The months of history covered by the data-leak rules on exports and downloads.',
    descAr: 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات في التصدير والتنزيل.',
    synonymsEn: ['dlp', 'defects', 'liability', 'months', 'warranty'],
    synonymsAr: ['ضمان', 'عيوب', 'أشهر', 'فترة'],
    defaultValue: 12,
  },
  {
    key: 'meetings.carry_over',
    group: 'registers',
    section: 'meeting-carry',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Carry open actions',
    titleAr: 'ترحيل الإجراءات المفتوحة',
    descEn: 'Carry open actions: shows a Carry open actions button on a meeting in entry that copies the open actions of the previous meeting of the same title and region into it. Off by default.',
    descAr: 'ترحيل الإجراءات المفتوحة: يظهر زر ترحيل الإجراءات المفتوحة في اجتماع قيد الإدخال ينسخ إليه الإجراءات المفتوحة من الاجتماع السابق بالعنوان والمنطقة نفسيهما. متوقف افتراضيا.',
    synonymsEn: ['meeting', 'meetings', 'carry', 'actions', 'open', 'previous'],
    synonymsAr: ['اجتماع', 'اجتماعات', 'ترحيل', 'إجراءات', 'مفتوحة', 'سابق'],
    defaultValue: { enabled: false },
  },
  {
    key: 'calendar.holiday_import_existing',
    group: 'data',
    section: 'imports',
    scope: 'general',
    adminOnly: false,
    titleEn: 'Holiday import: existing dates',
    titleAr: 'استيراد العطل: التواريخ الموجودة',
    descEn: 'What an import does with a date the calendar already holds: refuse the file or leave it.',
    descAr: 'ما يفعله الاستيراد بتاريخ موجود في التقويم: رفض الملف أو تركه كما هو.',
    synonymsEn: ['holiday', 'holidays', 'import', 'calendar', 'existing', 'reject', 'skip'],
    synonymsAr: ['عطلة', 'عطل', 'استيراد', 'تقويم', 'موجود', 'رفض', 'تخطي'],
    defaultValue: 'reject',
  },
  {
    key: 'invitations.expiry_hours',
    group: 'data',
    section: 'values',
    scope: 'general',
    adminOnly: true,
    titleEn: 'Invitation link lifetime (hours)',
    titleAr: 'مدة صلاحية رابط الدعوة (ساعات)',
    descEn: 'How long an invitation link lasts.',
    descAr: 'مدة صلاحية رابط الدعوة.',
    synonymsEn: ['invitation', 'invitations', 'link', 'expiry', 'hours', 'lifetime'],
    synonymsAr: ['دعوة', 'رابط', 'صلاحية', 'ساعات', 'مدة'],
    defaultValue: 72,
  },
  {
    // C2-3 (migration 10340): the gate key in the settings of settings: whether a System Admin may reset all settings at once. Seeded true.
    key: 'settings.allow_system_reset',
    group: 'data',
    section: 'values',
    scope: 'general',
    adminOnly: true,
    titleEn: 'Allow system reset',
    titleAr: 'السماح بإعادة تعيين النظام',
    descEn: 'Whether a System Admin may reset all settings at once.',
    descAr: 'ما إذا كان بإمكان مسؤول النظام إعادة تعيين كل الإعدادات دفعة واحدة.',
    synonymsEn: ['reset', 'system', 'allow'],
    synonymsAr: ['إعادة تعيين', 'النظام', 'سماح'],
    defaultValue: true,
  },
  {
    key: 'drafts.retention_days',
    group: 'data',
    section: 'values',
    scope: 'general',
    adminOnly: true,
    titleEn: 'Draft retention (days)',
    titleAr: 'مدة حفظ المسودات (أيام)',
    descEn: 'How long drafts are kept.',
    descAr: 'مدة حفظ المسودات.',
    synonymsEn: ['draft', 'drafts', 'retention', 'days', 'keep'],
    synonymsAr: ['مسودة', 'مسودات', 'حفظ', 'أيام', 'مدة'],
    defaultValue: 30,
  },
  {
    key: 'dashboard.snapshot_catchup_days',
    group: 'data',
    section: 'values',
    scope: 'general',
    adminOnly: true,
    titleEn: 'Dashboard snapshot catch-up (days)',
    titleAr: 'استدراك لقطات لوحة المعلومات (أيام)',
    descEn: 'How many days back a missed dashboard snapshot is caught up.',
    descAr: 'عدد الأيام التي يُستدرك فيها لقطة لوحة معلومات فائتة.',
    synonymsEn: ['snapshot', 'snapshots', 'catchup', 'dashboard', 'days'],
    synonymsAr: ['لقطة', 'لقطات', 'استدراك', 'لوحة', 'أيام'],
    defaultValue: 7,
  },
  {
    key: 'mail.retry_minutes',
    group: 'data',
    section: 'values',
    scope: 'general',
    adminOnly: true,
    titleEn: 'Mail retry waits (minutes)',
    titleAr: 'فترات إعادة محاولة البريد (دقائق)',
    descEn: 'The waits before a failed mail is tried again.',
    descAr: 'فترات الانتظار قبل إعادة محاولة بريد فاشل.',
    synonymsEn: ['mail', 'retry', 'retries', 'minutes', 'wait', 'waits'],
    synonymsAr: ['بريد', 'إعادة', 'محاولة', 'دقائق', 'انتظار'],
    defaultValue: [1, 5, 15, 60, 240],
  },
  {
    key: 'pmo.type',
    group: 'pmo',
    section: 'type',
    scope: 'pmo',
    adminOnly: false,
    titleEn: 'PMO type',
    titleAr: 'نوع مكتب إدارة المشاريع',
    descEn: 'The kind of PMO: Supportive, Controlling, Directive or Strategic. Every type has all features and all settings; the type starts in Controlling and can change at any time.',
    descAr: 'نوع مكتب إدارة المشاريع: داعم أو ضابط أو موجِّه أو استراتيجي. كل نوع فيه كل المزايا وكل الإعدادات؛ ويبدأ في الضابط ويمكن تغييره في أي وقت.',
    synonymsEn: ['pmo', 'type', 'supportive', 'controlling', 'directive', 'strategic', 'portfolio'],
    synonymsAr: ['مكتب', 'إدارة', 'مشاريع', 'نوع', 'داعم', 'ضابط', 'موجه', 'استراتيجي', 'محفظة'],
    defaultValue: 'controlling',
  },
  {
    key: 'pmo.evm.thresholds',
    group: 'pmo',
    section: 'evm',
    scope: 'pmo',
    adminOnly: false,
    titleEn: 'EVM thresholds',
    titleAr: 'عتبات القيمة المكتسبة',
    descEn: 'The cost and schedule thresholds that flag a project (earned value).',
    descAr: 'عتبات التكلفة والجدول التي تُنبّه على مشروع (القيمة المكتسبة).',
    synonymsEn: ['evm', 'earned', 'value', 'threshold', 'thresholds', 'cpi', 'spi', 'cost', 'schedule'],
    synonymsAr: ['قيمة', 'مكتسبة', 'عتبة', 'عتبات', 'تكلفة', 'جدول', 'مؤشر'],
    defaultValue: null,
  },
  {
    key: 'pmo.gates.policy',
    group: 'pmo',
    section: 'gates',
    scope: 'pmo',
    adminOnly: false,
    titleEn: 'Gate policy',
    titleAr: 'سياسة البوابات',
    descEn: 'The policy of the project gates: what a gate checks before a project passes.',
    descAr: 'سياسة بوابات المشاريع: ما تتحقق منه البوابة قبل عبور المشروع.',
    synonymsEn: ['gate', 'gates', 'policy', 'stage', 'approval'],
    synonymsAr: ['بوابة', 'بوابات', 'سياسة', 'مرحلة', 'اعتماد'],
    defaultValue: null,
  },
  {
    key: 'pmo.benefits.tracking',
    group: 'pmo',
    section: 'benefits',
    scope: 'pmo',
    adminOnly: false,
    titleEn: 'Benefits tracking',
    titleAr: 'تتبع المنافع',
    descEn: 'How project benefits are tracked against the plan.',
    descAr: 'كيفية تتبع منافع المشاريع مقابل الخطة.',
    synonymsEn: ['benefit', 'benefits', 'tracking', 'value', 'plan'],
    synonymsAr: ['منفعة', 'منافع', 'تتبع', 'قيمة', 'خطة'],
    defaultValue: null,
  },
  {
    key: 'pmo.risks.thresholds',
    group: 'pmo',
    section: 'risks',
    scope: 'pmo',
    adminOnly: false,
    titleEn: 'Risk thresholds',
    titleAr: 'عتبات المخاطر',
    descEn: 'The thresholds that raise a risk by score.',
    descAr: 'العتبات التي ترفع خطرًا حسب درجته.',
    synonymsEn: ['risk', 'risks', 'threshold', 'thresholds', 'score'],
    synonymsAr: ['خطر', 'مخاطر', 'عتبة', 'عتبات', 'درجة'],
    defaultValue: null,
  },
];

/** The registry entry of one key, or undefined when the key has no entry. */
export function registryEntry(key: string): SettingsRegistryEntry | undefined {
  return SETTINGS_REGISTRY.find((e) => e.key === key);
}

/** Every key the registry holds, in registry order. */
export function registryKeys(): string[] {
  return SETTINGS_REGISTRY.map((e) => e.key);
}

/** True when the registry holds this key and the key itself is well formed. */
export function isRegisteredKey(key: string): boolean {
  return isSettingKey(key) && registryEntry(key) !== undefined;
}
