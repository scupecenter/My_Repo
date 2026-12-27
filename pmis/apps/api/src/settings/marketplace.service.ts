import { Inject, Injectable, Optional } from '@nestjs/common';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbDoorService } from '../platform/db-door';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { MODULES } from '../permissions/catalogue';
import { canonicalJson, publicKeyFingerprint } from '../sales-readiness/signed-license';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { normaliseRemoteCatalog, remoteCatalogFingerprint } from './marketplace-remote';
import {
  isPlaceholderSecret, mapPayPalEvent, mapStripeEvent, paymentFingerprint, paypalAmount,
  paypalOrderBody, stripeCheckoutForm, validateMappings, verifyStripeSignature,
  type MappedPaymentEvent, type PaymentMapping,
} from './marketplace-payments';

interface PaymentsConfig {
  enabled: boolean; version: number; mappings: PaymentMapping[];
  stripe: { mode?: string; publishable_key?: string; secret_enc?: string;
    webhook_secret_enc?: string; fingerprint?: string | null };
  paypal: { mode?: string; client_id?: string; secret_enc?: string;
    webhook_id?: string; fingerprint?: string | null };
}

type CardKind = 'module' | 'custom_register' | 'ui_feature' | 'module_switch' | 'package';
/** on: live for everyone; restricted: live but grants limit who may use it; off: not live. */
type CardState = 'on' | 'off' | 'restricted';
/** The right the owning route checks, as a code the web names in words: a permission grid cell, or the System Admin bar. */
type OwnerRight = 'admin.settings:edit' | 'fields:edit' | 'system_admin' | null;

interface MarketplaceLastChange {
  at: string;
  by: string;
  /** The audit action of the last change (for example `weather_config_update`, `register_enable`). */
  action: string;
}

interface MarketplaceCard {
  /** Stable identity: `module:<key>`, `register:<module_key>`, `ui:<section>`, `switch:<key>`. */
  key: string;
  kind: CardKind;
  name_en: string;
  name_ar: string | null;
  summary_en: string | null;
  summary_ar: string | null;
  state: CardState;
  /** True when grants, not a switch, decide who may use the part (built-in modules and custom registers). */
  gated: boolean;
  /** True when the part has an owning switch. Turning it stays with the owning screen and its existing route. */
  switchable: boolean;
  /** The Settings screen that owns and configures the part. */
  settings_link: string | null;
  /** The caller may change the owning setting: the right the owning route itself checks (rule: the card's permission is the card owner's permission). */
  can_edit: boolean;
  /** The right the owning route checks (`admin.settings:edit`, `fields:edit`, `system_admin`); null where there is nothing to change (built-in modules). */
  owner_right: OwnerRight;
  /** Who may use the part, read from how the owner gates it. */
  audience_en: string | null;
  audience_ar: string | null;
  /** The owning setting's live version (its If-Match counter); null where the owner keeps none (built-in modules). */
  version: number | null;
  /** What the part works with; every part here is built into this system. */
  compat_en: string | null;
  compat_ar: string | null;
  /** The last change through the owning route, from the audit log; null for built-in modules (no switch) and parts never changed. */
  last_change: MarketplaceLastChange | null;
  /** The grants a built-in module offers (the vocabulary of the permission grid); null for the other kinds. */
  actions: string[] | null;
  /** E2 (0.15.5072): talks to an outside system; external and automatic options are OFF by default. */
  external: boolean;
  /** E3: the global external kill switch currently suspends this card's owner gate. */
  suspended: boolean;
  /** E1: the permissions this part needs and offers, disclosed on the card. */
  permissions_en: string;
  permissions_ar: string;
  /** E4: uninstall is disable/hide through the owner; data is always kept. */
  data_policy_en: string;
  data_policy_ar: string;
  /** E5: informational dependencies (card keys); enforcement stays with the owners. */
  depends_on: string[];
  /** Admin approval and role separation for changing this card. */
  approval_en: string;
  approval_ar: string;
  /** Security review / vulnerability-scan posture of this part. */
  security_en: string;
  security_ar: string;
  /** How a change is rolled back. */
  rollback_en: string;
  rollback_ar: string;
  /** Release, compatibility and changelog note. */
  release_en: string;
  release_ar: string;
}

export interface ExternalSuspended { suspended: boolean; version: number; can_edit: boolean }

/** Optional parts with a real on/off switch in the settings table. The catalogue reads the switch; the owning screen keeps the door. */
const MODULE_SWITCHES: readonly {
  key: string; setting: string; name_en: string; name_ar: string; summary_en: string; summary_ar: string;
  audience_en: string; audience_ar: string; link: string; right: Exclude<OwnerRight, null>; external: boolean; depends_on: string[];
}[] = [
  { key: 'weather', setting: 'weather.config', name_en: 'Weather overlay', name_ar: 'تراكب الطقس', summary_en: 'A weather forecast per site on the map and the site page.', summary_ar: 'توقّع الطقس لكل موقع على الخريطة وصفحة الموقع.', audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.', link: '/admin/settings/screens/weather', right: 'admin.settings:edit', external: true, depends_on: ['module:sites'] },
  { key: 'ocr', setting: 'documents.ocr_enabled', name_en: 'Scanned-document text (OCR)', name_ar: 'قراءة نص المستندات الممسوحة (OCR)', summary_en: 'Reads the text of scanned documents so search finds them.', summary_ar: 'تقرأ نص المستندات الممسوحة ضوئيًّا ليجدها البحث.', audience_en: 'Everyone who searches documents.', audience_ar: 'كل من يبحث في المستندات.', link: '/admin/settings/documents/search', right: 'system_admin', external: false, depends_on: ['module:library'] },
  { key: 'updater', setting: 'updater.feed', name_en: 'Updater and support centre', name_ar: 'المحدّث ومركز الدعم', summary_en: 'Checks the pinned vendor feed for a signed update and shows the support centre link. Off by default.', summary_ar: 'يفحص موجز المورّد المثبّت بحثًا عن تحديث موقّع ويعرض رابط مركز الدعم. متوقف افتراضيًا.', audience_en: 'System administrators; the support link is shown to users through the Support Centre.', audience_ar: 'مديرو النظام؛ ويظهر رابط الدعم للمستخدمين عبر مركز الدعم.', link: '/admin/settings/screens/marketplace', right: 'system_admin', external: true, depends_on: [] },
  { key: 'outbound', setting: 'integrations.outbound_enabled', name_en: 'Outbound integrations', name_ar: 'التكاملات الصادرة', summary_en: 'Sends notices to outside systems (webhooks, Slack or Teams).', summary_ar: 'ترسل التنبيهات إلى الأنظمة الخارجية (webhooks وSlack وTeams).', audience_en: 'The connected outside systems.', audience_ar: 'الأنظمة الخارجية الموصولة.', link: '/admin/settings/alerts/outbound', right: 'admin.settings:edit', external: true, depends_on: [] },
];

/** Names and one-line purposes of the interface-feature sections; a section the map does not know yet falls back to its key. */
const UI_FEATURES: Record<string, { name_en: string; name_ar: string; summary_en: string; summary_ar: string }> = {
  avatars: { name_en: 'Avatars', name_ar: 'الصور الرمزية', summary_en: 'The pictures of people in lists and headers (style, shape, palette).', summary_ar: 'صور الأشخاص في القوائم والترويسات (النمط والشكل والألوان).' },
  new_badge: { name_en: 'New badge', name_ar: 'شارة «جديد»', summary_en: 'A "New" badge beside a feature that now sits next to the old way, for a number of days after its release.', summary_ar: 'شارة «جديد» بجانب ميزة تقف إلى جانب الطريقة القديمة، لأيام معدودة بعد إطلاقها.' },
};

/**
 * Arabic names of the built-in modules (the permission catalogue keeps English only). The web menu translations (`nav.<key>`) are the vocabulary;
 * a module missing here falls back to its English name. Kept next to the catalogue merge so a new module without a translation still reads clearly.
 */
const MODULES_AR: Record<string, string> = {
  sites: 'ماستر المواقع', library: 'المكتبة', approvals: 'الموافقات', my_work: 'عملي', time: 'تتبع الوقت', daily_plan: 'الخطة اليومية',
  dashboard: 'لوحة المؤشرات', reports: 'التقارير', templates: 'القوالب', procurement: 'المشتريات', contractors: 'الشركات',
  rf_design: 'الترددات والتصميم', acquisition: 'الاستحواذ', gecol: 'كهرباء GECOL', hlc: 'الفايبر', permits_hse: 'التصاريح والسلامة',
  warehouse: 'المخزن', quality: 'ضبط الجودة', issues: 'سجل المشاكل', risks: 'سجل المخاطر', change_control: 'ضبط التغييرات',
  readiness: 'الجاهزية والتسليم', as_built: 'كما نُفذ', meetings: 'الاجتماعات', dismantle: 'الفك', car_dispatcher: 'توزيع السيارات',
  financial_advances: 'العهد المالية', incidents: 'الحوادث والأمن', lessons_learned: 'الدروس المستفادة', invoices: 'الفواتير',
  deliverables: 'التسليمات', tools_equipment: 'العدد والمعدات', contract_boq: 'كميات العقد (BOQ)', warranty_dlp: 'الضمان / متتبع DLP',
  absence: 'الغياب والتغطية', messages: 'الرسائل', announcements: 'التنبيهات', audit: 'سجل التدقيق', views: 'العروض المحفوظة',
  users: 'المستخدمون (إعداد)', assignments: 'إسنادات الأدوار (إعداد)', groups: 'المجموعات (إعداد)', roles: 'الأدوار (إعداد)',
  permission_profiles: 'ملفات الصلاحيات (إعداد)', regions: 'المناطق (إعداد)', workflow_versions: 'نسخ سير العمل (إعداد)',
  task_definitions: 'تعريفات المهام (إعداد)', document_types: 'مكتبة المستندات (إعداد)', calendars: 'تقويم العمل (إعداد)',
  sla_rules: 'قواعد SLA (إعداد)', weights: 'أوزان التقييم (إعداد)', baseline: 'خط الأساس (إعداد)', settings: 'الإعدادات (إعداد)',
  fields: 'الحقول المخصصة (إعداد)', lists: 'القوائم (إعداد)', warehouse_items: 'ماستر أصناف المخزن (إعداد)', matrix: 'مصفوفة المسؤوليات (إعداد)',
};

const BUILT_IN = { compat_en: 'Built into this system; nothing to install.', compat_ar: 'مدمج في هذا النظام؛ لا يحتاج تثبيتًا.' };

/** FT-32 extras (0.15.5072): one disclosure block per card; enforcement stays with each owner. */
const DATA_POLICY = { data_policy_en: 'Uninstall = disable/hide through the owner; all data is kept, never deleted.', data_policy_ar: 'إلغاء التثبيت = تعطيل/إخفاء عبر المالك؛ كل البيانات محفوظة ولا تحذف أبدًا.' };
const SECURITY = { security_en: 'Built-in part, reviewed in this system; SAST, secrets and dependency vulnerability scans gate every release. External options are OFF by default.', security_ar: 'جزء مدمج مراجع داخل هذا النظام؛ فحوص SAST والأسرار وثغرات الاعتماديات بوابة لكل إصدار. الخيارات الخارجية موقوفة افتراضيًا.' };
const ROLLBACK = { rollback_en: 'Rollback is the reverse switch through the same owning route, with reason, If-Match and audit.', rollback_ar: 'التراجع هو عكس المفتاح عبر المسار المالك نفسه، مع السبب وIf-Match والتدقيق.' };
const RELEASE = { release_en: 'Built-in release; the owner version above is its live version and changes are recorded in the CHANGELOG.', release_ar: 'إصدار مدمج؛ إصدار المالك أعلاه هو إصداره الحي والتغييرات مسجلة في سجل التغييرات.' };
const approvalFor = (right: OwnerRight) => right === 'system_admin'
  ? { approval_en: 'Approval: System Admin only; the requester never approves or applies an own request, and the external kill switch is separate.', approval_ar: 'الموافقة: مدير النظام فقط؛ الطالب لا يعتمد طلبه ولا يطبقه، ومفتاح إيقاف الخارجي منفصل.' }
  : right
    ? { approval_en: `Approval: a holder of ${right} installs or removes it with a recorded reason and audit; a System Admin separately controls the external kill switch.`, approval_ar: 'الموافقة: حامل حق المالك يثبت أو يزيل مع سبب مسجل وتدقيق؛ ومدير النظام يتحكم منفصلا في مفتاح إيقاف الخارجي.' }
    : { approval_en: 'Approval: no install switch; grants are approved on the Roles screen and audited there.', approval_ar: 'الموافقة: لا مفتاح تثبيت؛ الصلاحيات تعتمد في شاشة الأدوار وتدقق هناك.' };
const permissionsFor = (right: OwnerRight, actions: string[] | null) => ({
  permissions_en: actions?.length ? `Permissions offered: ${actions.join(', ')}.` : right ? `Permission needed to change it: ${right}.` : 'Permissions are decided by grants on the Roles screen.',
  permissions_ar: actions?.length ? `الصلاحيات المعروضة: ${actions.join('، ')}.` : right ? 'الصلاحية اللازمة لتغييره هي حق مالكه المذكور في البطاقة.' : 'الصلاحيات تقررها المنح في شاشة الأدوار.',
});
const extras = (right: OwnerRight, actions: string[] | null, external: boolean, depends_on: string[], suspended: boolean) => ({
  external, suspended, ...permissionsFor(right, actions), ...DATA_POLICY, depends_on, ...approvalFor(right), ...SECURITY, ...ROLLBACK, ...RELEASE,
});

const human = (k: string): string => k.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** The setting keys and register keys each card's last change is read from (audit: entity_type 'setting' or 'register'). */
const SETTING_AUDIT_KEYS = ['ui.features', 'integrations.external_suspended', ...MODULE_SWITCHES.map((s) => s.setting)];

/**
 * FT-32 (contract 0.15.5072, spec `docs/specs/ft32-app-marketplace.md`): the App Marketplace (سوق الإضافات) catalogue. It merges the four sources
 * that already exist - the built-in module list (`permissions/catalogue.ts`), the custom registers (`register_definitions.is_custom`), the interface
 * features (`ui.features`) and the module switches of the settings table - into one list. It stores no state of its own (rule 1 of the spec): every
 * state is read live from the owner, and every card's edit right is the right the owning route itself checks (`fields` edit for custom registers,
 * `admin.settings` edit for the settings-table switches, System Admin for the OCR switch). The read needs View on admin.settings; a card the caller
 * may not change reads its owner right so the screen shows it read only with the reason (rule 3 of the spec). The last change comes from the audit
 * log (the owning routes already write it); a card never changed through its owner shows none.
 */
@Injectable()
export class MarketplaceService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig) {}

  /** GET /settings/marketplace */
  async get(): Promise<{ cards: MarketplaceCard[]; counts: { total: number; on: number; off: number; restricted: number }; external_suspended: ExternalSuspended }> {
    // The read needs View on admin.settings; a settings editor may view too (N-050: edit implies view for settings reads,
    // as app_may_view_security_settings does for the security pages). The catalogue is global, so a region-limited delegation
    // does not count: the same global test library.service and team-scope-match apply (is_admin AND region filter IS NULL).
    const gate = await this.door.queryRows<{ ok: boolean }[]>`SELECT (
      (app_actor_is_admin('admin.settings', 'view'::"PermissionAction") AND app_actor_region_filter('admin.settings', 'view'::"PermissionAction") IS NULL)
      OR (app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") AND app_actor_region_filter('admin.settings', 'edit'::"PermissionAction") IS NULL)
    ) AS ok`;
    if (!gate[0]?.ok) throw new ProblemException(403, 'action_forbidden', { detail: 'You need view on admin.settings.' });
    const settingsEdit = await this.access.isAdmin('admin.settings', 'edit');
    const fieldsEdit = await this.access.isAdmin('fields', 'edit');
    const sysAdmin = await this.access.isSystemAdmin();
    const can = (right: Exclude<OwnerRight, null>): boolean =>
      right === 'system_admin' ? sysAdmin : right === 'fields:edit' ? fieldsEdit : settingsEdit;
    const killRows = await this.door.queryRows<{ value: unknown }[]>(Prisma.sql`
      SELECT value FROM public.settings WHERE key = 'integrations.external_suspended'`);
    const killValue = killRows[0]?.value as { suspended?: unknown; version?: unknown } | boolean | undefined;
    const suspended = killValue === true || (typeof killValue === 'object' && killValue !== null && killValue.suspended === true);
    const killVersion = typeof killValue === 'object' && killValue !== null && typeof killValue.version === 'number' ? killValue.version : 0;
    const cards: MarketplaceCard[] = [];

    // 1. Built-in modules: always installed; the grants decide who may use them, so they read restricted and carry no switch.
    for (const m of MODULES) {
      const nameAr = MODULES_AR[m.key] ?? null;
      cards.push({
        key: `module:${m.key}`, kind: 'module', name_en: m.name_en, name_ar: nameAr,
        summary_en: m.screens?.length ? `Screens: ${m.screens.map((s) => s.name_en).join(', ')}.` : 'A built-in module.',
        summary_ar: m.screens?.length ? `الشاشات: ${m.screens.map((s) => s.name_en).join(', ')}.` : 'وحدة مدمجة.',
        state: 'restricted', gated: true, switchable: false, settings_link: '/admin/roles', can_edit: false, owner_right: null,
        audience_en: `People with a ${m.name_en} grant.`, audience_ar: `من لديهم صلاحية «${nameAr ?? m.name_en}».`,
        version: null, ...BUILT_IN, last_change: null, actions: m.actions, ...extras(null, m.actions, false, [], false),
      });
    }

    // 2. Custom registers: enabled is the live switch, is_active the hidden flag; a hidden or not-yet-enabled register reads off (the Custom registers screen owns both).
    const custom = await this.door.queryRows<{ module_key: string; register_key: string; name_en: string; name_ar: string | null; enabled: boolean; is_active: boolean; version: number }[]>(Prisma.sql`
      SELECT module_key, register_key, name_en, name_ar, enabled, is_active, version FROM public.register_definitions WHERE is_custom ORDER BY sort_order, register_key`);
    for (const r of custom) {
      const live = r.enabled && r.is_active;
      cards.push({
        key: `register:${r.module_key}`, kind: 'custom_register', name_en: r.name_en, name_ar: r.name_ar?.trim() || null,
        summary_en: 'A custom register.', summary_ar: 'سجل مخصص.',
        state: live ? 'restricted' : 'off', gated: true, switchable: true, settings_link: '/admin/settings/registers/custom',
        can_edit: can('fields:edit'), owner_right: 'fields:edit',
        audience_en: 'People with a grant on its module.', audience_ar: 'من لديهم صلاحية على وحدته.',
        version: r.version, ...BUILT_IN, last_change: null, actions: null, ...extras('fields:edit', null, false, [], false),
      });
    }

    // 3. Interface features (ui.features): one card per section; a section with an `enabled` flag reads it, every other section is on.
    const ui = (await this.door.queryRows<{ j: { sections?: Record<string, Record<string, unknown>> | null; version?: number } }[]>(Prisma.sql`SELECT ui_features_json() AS j`))[0]?.j;
    for (const [section, value] of Object.entries(ui?.sections ?? {})) {
      const known = UI_FEATURES[section];
      const enabled = value && typeof value.enabled === 'boolean' ? value.enabled : true;
      cards.push({
        key: `ui:${section}`, kind: 'ui_feature', name_en: known?.name_en ?? human(section), name_ar: known?.name_ar ?? null,
        summary_en: known?.summary_en ?? null, summary_ar: known?.summary_ar ?? null,
        state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: '/admin/settings/screens/interface',
        can_edit: can('admin.settings:edit'), owner_right: 'admin.settings:edit',
        audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.',
        version: typeof ui?.version === 'number' ? ui.version : null, ...BUILT_IN, last_change: null, actions: null, ...extras('admin.settings:edit', null, false, [], false),
      });
    }

    // 4. Module switches of the settings table (all off by default until an admin turns them on).
    const rows = await this.door.queryRows<{ key: string; value: unknown }[]>(Prisma.sql`
      SELECT key, value FROM public.settings WHERE key IN ('weather.config', 'documents.ocr_enabled', 'integrations.outbound_enabled', 'updater.feed')`);
    const values = new Map(rows.map((r) => [r.key, r.value]));
    for (const s of MODULE_SWITCHES) {
      const v = values.get(s.setting);
      const enabled = typeof v === 'boolean' ? v : v !== null && typeof v === 'object' && typeof (v as { enabled?: unknown }).enabled === 'boolean' ? (v as { enabled: boolean }).enabled : false;
      const version = v !== null && typeof v === 'object' && typeof (v as { version?: unknown }).version === 'number' ? (v as { version: number }).version : null;
      cards.push({
        key: `switch:${s.key}`, kind: 'module_switch', name_en: s.name_en, name_ar: s.name_ar, summary_en: s.summary_en, summary_ar: s.summary_ar,
        state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: s.link,
        can_edit: can(s.right), owner_right: s.right,
        audience_en: s.audience_en, audience_ar: s.audience_ar,
        version, ...BUILT_IN, last_change: null, actions: null, ...extras(s.right, null, s.external, s.depends_on, s.external && suspended),
      });
    }

    // 5. The External access card: the global kill switch itself (E1). Display only here; the header control owns the flip through its own route.
    cards.push({
      key: 'switch:external', kind: 'module_switch', name_en: 'External access', name_ar: 'الوصول الخارجي',
      summary_en: 'Suspends every external-facing part at once (the weather overlay, the outbound integrations and the updater feed).', summary_ar: 'يعلّق كل الأجزاء الخارجية دفعة واحدة (تراكب الطقس والتكاملات الصادرة وموجز التحديث).',
      state: suspended ? 'off' : 'on', gated: false, switchable: false, settings_link: null,
      can_edit: sysAdmin, owner_right: 'system_admin',
      audience_en: 'System Admin only.', audience_ar: 'مشرف النظام فقط.',
      version: killVersion, ...BUILT_IN, last_change: null, actions: null, ...extras('system_admin', null, false, [], false),
    });

    // 6. Installed packages (install from file): the registry setting is their owner; a custom-register
    // package also appears above as its register card once created.
    for (const pkg of (await this.packages()).items) {
      cards.push({
        key: `package:${pkg.key}`, kind: 'package', name_en: pkg.name_en, name_ar: pkg.name_ar,
        summary_en: `Installed from file, version ${pkg.version} (${pkg.kind}).`,
        summary_ar: `مثبت من ملف، الإصدار ${pkg.version} (${pkg.kind}).`,
        state: pkg.enabled ? 'on' : 'off', gated: false, switchable: true,
        settings_link: '/admin/settings/screens/marketplace', can_edit: sysAdmin, owner_right: 'system_admin',
        audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.', version: null,
        compat_en: 'Installed package; no code runs from the file.', compat_ar: 'حزمة مثبتة؛ لا كود يعمل من الملف.',
        last_change: null, actions: null, ...extras('system_admin', null, false, [], false),
      });
    }

    // The last change of every card with an owner that writes audit: one query over the audit log (the owning routes already write the rows).
    const registerKeys = custom.map((r) => r.register_key);
    if (registerKeys.length || SETTING_AUDIT_KEYS.length) {
      const lastRows = await this.door.queryRows<{ entity_type: string; entity_id: string; action: string; at: Date; by: string | null }[]>(Prisma.sql`
        SELECT s.entity_type, s.entity_id, s.action, s.at, u.display_name AS by
        FROM (
          SELECT a.entity_type, a.entity_id, a.action, a.at, a.actor_id,
                 row_number() OVER (PARTITION BY a.entity_type, a.entity_id ORDER BY a.at DESC, a.id DESC) AS rn
          FROM public.audit_log a
          WHERE (a.entity_type = 'setting' AND a.entity_id = ANY(${SETTING_AUDIT_KEYS}::text[]))
             OR (a.entity_type = 'register' AND a.entity_id = ANY(${registerKeys}::text[]))
        ) s LEFT JOIN public.users u ON u.id = s.actor_id
        WHERE s.rn = 1`);
      const lastBy = new Map(lastRows.map((r) => [`${r.entity_type}:${r.entity_id}`, { at: r.at instanceof Date ? r.at.toISOString() : String(r.at), by: r.by ?? '', action: r.action }]));
      const regByModule = new Map(custom.map((r) => [r.module_key, r.register_key]));
      for (const c of cards) {
        const auditKey = c.kind === 'custom_register' ? `register:${regByModule.get(c.key.slice('register:'.length))}`
          : c.kind === 'ui_feature' ? 'setting:ui.features'
          : c.key === 'switch:external' ? 'setting:integrations.external_suspended'
          : c.kind === 'module_switch' ? `setting:${MODULE_SWITCHES.find((s) => s.key === c.key.slice('switch:'.length))?.setting}`
          : null;
        if (auditKey) c.last_change = lastBy.get(auditKey) ?? null;
      }
    }

    const on = cards.filter((c) => c.state === 'on').length;
    const restricted = cards.filter((c) => c.state === 'restricted').length;
    return { cards, counts: { total: cards.length, on, off: cards.length - on - restricted, restricted }, external_suspended: { suspended, version: killVersion, can_edit: sysAdmin } };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The external kill switch is System Admin only.' });
    }
  }

  /** GET /settings/marketplace/external-suspended (System Admin only). */
  async getExternalSuspended(): Promise<ExternalSuspended> {
    await this.requireSystemAdmin();
    const rows = await this.door.queryRows<{ j: { suspended: boolean; version: number } }[]>`SELECT admin_external_suspended_json() AS j`;
    return { ...rows[0]!.j, can_edit: true };
  }

  /** PUT /settings/marketplace/external-suspended (System Admin only, If-Match, reason, audited in the SQL door). */
  async setExternalSuspended(ifMatch: string | undefined, raw: unknown): Promise<ExternalSuspended> {
    await this.requireSystemAdmin();
    const version = parseIfMatch(ifMatch);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000), suspended: z.boolean() }).strict(), raw);
    const rows = await this.door.queryRows<{ j: { suspended: boolean; version: number } }[]>(Prisma.sql`
      SELECT admin_save_external_suspended(${b.suspended}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return { ...rows[0]!.j, can_edit: true };
  }
  // ---- Install from file (activation): a vendor-signed JSON package, no code runs from it ----
  private async packages(): Promise<{ items: PackageRecord[]; version: number }> {
    // No catch-all: inside the request transaction a failed read aborts the
    // transaction anyway, and masking it as "no packages" would turn a database
    // failure into a false not-installed answer (or a duplicate register).
    const rows = await this.door.queryRows<{ j: { items: PackageRecord[]; version: number } }[]>`SELECT marketplace_packages_json() AS j`;
    return rows[0]?.j ?? { items: [], version: 0 };
  }
  private async savePackages(items: PackageRecord[], reason: string, version: number): Promise<{ items: PackageRecord[]; version: number }> {
    const rows = await this.door.queryRows<{ j: { items: PackageRecord[]; version: number } }[]>(Prisma.sql`
      SELECT admin_save_marketplace_packages(${JSON.stringify(items)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    // Incoming FKs: keep marketplace_package_links in step (register/users/release).
    await this.door.queryRows(Prisma.sql`SELECT marketplace_package_links_sync(${JSON.stringify(items)}::jsonb) AS j`);
    return rows[0]!.j;
  }

  /** The one vendor public key: entered and enabled in Settings as license.vendor_key
   * (activation), read through activation_setting_json - the same key signed-license
   * verification uses. No server-environment or server-file fallback: absent, disabled,
   * wiped or placeholder refuses new packages fail-closed while installed packages keep
   * working (list/enable/wipe/translations never read the key). The existence guard keeps
   * this carrier safe before the activation settings door lands: a missing door is a
   * clean refusal, never a transaction-aborting error. A trusted_key_fingerprint entered
   * in the signed-update trust settings must match, exactly as on the license path. */
  private async vendorKeyPem(): Promise<string | null> {
    const door = await this.door.queryRows<{ ok: boolean }[]>`
      SELECT to_regprocedure('public.activation_setting_json(text)') IS NOT NULL AS ok`;
    if (!door[0]?.ok) return null;
    const rows = await this.door.queryRows<
      { j: { value?: { enabled?: unknown; public_key_pem?: unknown } } }[]>(
      Prisma.sql`SELECT activation_setting_json('license.vendor_key'::text) AS j`);
    const value = rows[0]?.j?.value;
    const pem = value?.enabled === true && typeof value.public_key_pem === 'string'
      ? value.public_key_pem.trim() : '';
    if (!pem || pem.includes('PRIVATE KEY') || pem.includes('REPLACE_WITH')) return null;
    try {
      if (createPublicKey(pem).asymmetricKeyType !== 'ed25519') return null;
    } catch { return null; }
    const trustDoor = await this.door.queryRows<{ ok: boolean }[]>`
      SELECT to_regprocedure('public.sales_update_trust_settings_state()') IS NOT NULL AS ok`;
    if (trustDoor[0]?.ok) {
      const trust = await this.door.queryRows<
        { j: { settings?: { trusted_key_fingerprint?: unknown } } }[]>`
        SELECT sales_update_trust_settings_state() AS j`;
      const trusted = typeof trust[0]?.j?.settings?.trusted_key_fingerprint === 'string'
        ? trust[0].j.settings.trusted_key_fingerprint.trim().toLowerCase() : '';
      if (trusted && trusted !== publicKeyFingerprint(pem)) return null;
    }
    return pem;
  }

  /** POST /settings/marketplace/packages/test - verify a package file without installing it. */
  async testPackage(file: { buffer: Buffer; size: number } | undefined) {
    await this.requireSystemAdmin();
    const pkg = parsePackage(file, await this.vendorKeyPem());
    const existing = (await this.packages()).items.find((x) => x.key === pkg.key);
    return { ok: true, key: pkg.key, kind: pkg.kind, name_en: pkg.name_en, name_ar: pkg.name_ar, version: pkg.version,
      already_installed: Boolean(existing), detail: existing ? 'Valid package; it is already installed and installing replaces it.' : 'Valid package; ready to install.' };
  }

  /** POST /settings/marketplace/packages/install - install from file, actually creating its part. */
  async installPackage(file: { buffer: Buffer; size: number } | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const pkg = parsePackage(file, await this.vendorKeyPem());
    await this.requireEntitlement(pkg.key);
    const reg = await this.packages();
    const existing = reg.items.find((x) => x.key === pkg.key);
    let registerKey: string | null = existing?.register_key ?? null;
    if (existing?.register_key && pkg.kind !== 'custom_register') {
      // The key is being replaced by a different kind: hide the old register
      // (its data is kept) instead of leaving it active with no package owning it.
      await this.door.queryRows(Prisma.sql`
        SELECT admin_register_update(${existing.register_key}::text, ${JSON.stringify({ is_active: false })}::jsonb, ${b.reason}::text, ${null}::int) AS r`);
      registerKey = null;
    }
    if (pkg.kind === 'custom_register' && existing?.register_key) {
      // Reinstall/update of the same register package: the scope flags cannot
      // change after creation, so a differing file is refused rather than
      // silently half-applied; names and the active switch do update.
      if (existing.payload.site_scoped !== pkg.payload.site_scoped
        || existing.payload.multiple_per_site !== pkg.payload.multiple_per_site) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'This package changes the register scope (site_scoped/multiple_per_site), which cannot change after creation. Wipe the package first, then install.',
        });
      }
      await this.door.queryRows(Prisma.sql`
        SELECT admin_register_update(${existing.register_key}::text,
          ${JSON.stringify({ name_en: pkg.payload.name_en, name_ar: pkg.payload.name_ar ?? null, is_active: true })}::jsonb,
          ${b.reason}::text, ${null}::int) AS r`);
    }
    if (pkg.kind === 'custom_register' && !registerKey) {
      const made = await this.door.queryRows<{ r: { register_key?: string } }[]>(Prisma.sql`
        SELECT admin_register_create(${pkg.payload.name_en}::text, ${pkg.payload.name_ar ?? null}::text,
          ${pkg.payload.site_scoped}::boolean, ${pkg.payload.multiple_per_site}::boolean, ${b.reason}::text) AS r`);
      registerKey = made[0]?.r.register_key ?? null;
      if (!registerKey) throw new ProblemException(500, 'internal_error', { detail: 'The package register was not created.' });
    }
    const record: PackageRecord = { key: pkg.key, kind: pkg.kind, name_en: pkg.name_en, name_ar: pkg.name_ar,
      version: pkg.version, enabled: true, register_key: registerKey, payload: pkg.payload,
      installed_at: new Date().toISOString() };
    const items = [...reg.items.filter((x) => x.key !== pkg.key), record];
    const saved = await this.savePackages(items, b.reason, reg.version);
    return { installed: record, version: saved.version };
  }

  /** GET /settings/marketplace/packages */
  async listPackages() {
    await this.requireSystemAdmin();
    const reg = await this.packages();
    return { items: reg.items.map((x) => { const { payload, ...rest } = x; void payload; return rest; }), version: reg.version };
  }

  /** PUT /settings/marketplace/packages/:key/enabled - enable or disable an installed package. */
  async setPackageEnabled(key: string, raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const reg = await this.packages();
    const pkg = reg.items.find((x) => x.key === key);
    if (!pkg) throw new ProblemException(404, 'not_found', { detail: 'This package is not installed.' });
    if (pkg.kind === 'custom_register' && pkg.register_key) {
      await this.door.queryRows(Prisma.sql`
        SELECT admin_register_update(${pkg.register_key}::text, ${JSON.stringify({ is_active: b.enabled })}::jsonb, ${b.reason}::text, ${null}::int) AS r`);
    }
    const items = reg.items.map((x) => x.key === key ? { ...x, enabled: b.enabled } : x);
    const saved = await this.savePackages(items, b.reason, reg.version);
    return { key, enabled: b.enabled, version: saved.version };
  }

  /** DELETE /settings/marketplace/packages/:key - wipe the package; register data is kept, hidden. */
  async wipePackage(key: string, raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const reg = await this.packages();
    const pkg = reg.items.find((x) => x.key === key);
    if (!pkg) throw new ProblemException(404, 'not_found', { detail: 'This package is not installed.' });
    if (pkg.kind === 'custom_register' && pkg.register_key) {
      await this.door.queryRows(Prisma.sql`
        SELECT admin_register_update(${pkg.register_key}::text, ${JSON.stringify({ is_active: false })}::jsonb, ${b.reason}::text, ${null}::int) AS r`);
    }
    const saved = await this.savePackages(reg.items.filter((x) => x.key !== key), b.reason, reg.version);
    return { key, wiped: true, version: saved.version };
  }


  // ---- Remote catalog (package 41): vendor catalog over pinned https ----
  private remoteKey(): Buffer {
    const key = this.config ? parseEncKey(this.config.totpEncKey) : null;
    if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The secret key is not configured.' });
    return key;
  }
  private async remoteConfig(): Promise<{ enabled: boolean; catalog_url: string; secret_enc: string; version: number }> {
    const rows = await this.door.queryRows<{ j: { enabled?: boolean; catalog_url?: string; secret_enc?: string; version?: number } }[]>`
      SELECT marketplace_remote_json() AS j`;
    const j = rows[0]?.j ?? {};
    return { enabled: j.enabled === true, catalog_url: j.catalog_url ?? '',
      secret_enc: j.secret_enc ?? '', version: j.version ?? 0 };
  }
  private remoteSecret(cfg: { secret_enc: string }): string {
    if (!cfg.secret_enc) return '';
    try { return decryptSecret(this.remoteKey(), 'marketplace.remote', cfg.secret_enc).toString('utf8'); }
    catch { return ''; }
  }
  private async fetchRemote(url: string, secret: string, maxBytes: number, secretOrigin?: string): Promise<Buffer> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      throw new ProblemException(422, 'validation_failed', { detail: `The catalog address was refused: ${resolved.error}.` });
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    // The catalog secret is only ever sent to the catalog's own origin:
    // a download_url on another host must not receive it.
    let sameOrigin = true;
    if (secretOrigin) {
      try { sameOrigin = new URL(url).origin === new URL(secretOrigin).origin; } catch { sameOrigin = false; }
    }
    if (secret && sameOrigin) headers.authorization = `Bearer ${secret}`;
    const res = await requestPinnedHttpsBody(resolved.target,
      { method: 'GET', headers, timeoutMs: 20_000, maxResponseBytes: maxBytes });
    if (res.status < 200 || res.status >= 300) {
      throw new ProblemException(422, 'validation_failed', { detail: `The remote catalog refused the request (${res.status}).` });
    }
    return res.body;
  }
  /** GET remote config summary: secret presence + fingerprint only. */
  async getRemoteCatalog() {
    await this.requireSystemAdmin();
    const cfg = await this.remoteConfig();
    return { enabled: cfg.enabled, catalog_url: cfg.catalog_url,
      secret_configured: Boolean(cfg.secret_enc), version: cfg.version,
      config_fingerprint: remoteCatalogFingerprint(cfg.catalog_url, Boolean(cfg.secret_enc)) };
  }
  /**
   * Save the remote catalog config. Enabling (or changing URL/secret) probes
   * the catalog in this same save; a failed probe refuses the whole save.
   */
  async saveRemoteCatalog(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({
      enabled: z.boolean().default(false),
      catalog_url: z.string().trim().max(500).default(''),
      secret: z.string().max(500).optional(),
      clear_secret: z.boolean().default(false),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const cur = await this.remoteConfig();
    const secret = b.clear_secret ? '' : (b.secret ?? this.remoteSecret(cur));
    if (b.enabled) {
      if (!b.catalog_url.startsWith('https://')) {
        throw new ProblemException(422, 'validation_failed', { detail: 'An https catalog URL is required before enabling.' });
      }
      const changed = !cur.enabled || cur.catalog_url !== b.catalog_url
        || remoteCatalogFingerprint(b.catalog_url, Boolean(secret))
          !== remoteCatalogFingerprint(cur.catalog_url, Boolean(cur.secret_enc));
      if (changed) {
        const body = await this.fetchRemote(b.catalog_url, secret, 2 * 1024 * 1024);
        try { JSON.parse(body.toString('utf8')); } catch {
          throw new ProblemException(422, 'validation_failed', { detail: 'The remote catalog did not return JSON; it was not enabled.' });
        }
      }
    }
    const value = { enabled: b.enabled, catalog_url: b.catalog_url,
      secret_enc: secret ? encryptSecret(this.remoteKey(), 'marketplace.remote', Buffer.from(secret, 'utf8')) : '' };
    const rows = await this.door.queryRows<{ j: { version: number } }[]>(Prisma.sql`
      SELECT admin_save_marketplace_remote(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${cur.version}::int) AS j`);
    return { enabled: b.enabled, catalog_url: b.catalog_url,
      secret_configured: Boolean(secret), version: rows[0]?.j.version ?? cur.version + 1,
      config_fingerprint: remoteCatalogFingerprint(b.catalog_url, Boolean(secret)) };
  }
  /** Test the stored (or candidate) catalog without enabling it. */
  async testRemoteCatalog(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({
      catalog_url: z.string().trim().max(500).optional(),
      secret: z.string().max(500).optional(),
    }).strict(), raw ?? {});
    const cur = await this.remoteConfig();
    const url = b.catalog_url || cur.catalog_url;
    const secret = b.secret ?? this.remoteSecret(cur);
    const body = await this.fetchRemote(url, secret, 2 * 1024 * 1024);
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>; } catch {
      throw new ProblemException(422, 'validation_failed', { detail: 'The remote catalog did not return JSON.' });
    }
    const page = normaliseRemoteCatalog(payload, {});
    return { ok: true, items: page.items.length,
      config_fingerprint: remoteCatalogFingerprint(url, Boolean(secret)) };
  }
  /** Browse the remote catalog, cursor-paged, with update flags. */
  async browseRemoteCatalog(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ cursor: z.string().trim().max(500).optional() }).strict(), raw ?? {});
    const cfg = await this.remoteConfig();
    if (!cfg.enabled || !cfg.catalog_url) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The remote catalog is off. Enable it in Settings first.' });
    }
    const url = b.cursor
      ? `${cfg.catalog_url}${cfg.catalog_url.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(b.cursor)}`
      : cfg.catalog_url;
    const body = await this.fetchRemote(url, this.remoteSecret(cfg), 2 * 1024 * 1024);
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>; } catch {
      throw new ProblemException(422, 'validation_failed', { detail: 'The remote catalog did not return JSON.' });
    }
    const installed = Object.fromEntries((await this.packages()).items.map((x) => [x.key, x.version]));
    return normaliseRemoteCatalog(payload, installed);
  }
  /**
   * Download one catalog package over pinned https, verify its catalog
   * checksum (when listed) and then the vendor signature through the same
   * parsePackage gate as a file install, and install/update it.
   */
  async installRemotePackage(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({
      key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const page = await this.browseRemoteCatalog({});
    let item = page.items.find((x) => x.key === b.key);
    let cursor = page.next_cursor;
    while (!item && cursor) {
      const next = await this.browseRemoteCatalog({ cursor });
      item = next.items.find((x) => x.key === b.key);
      cursor = next.next_cursor;
    }
    if (!item) throw new ProblemException(404, 'not_found', { detail: 'This package is not in the remote catalog.' });
    if (!item.checksum_sha256) {
      throw new ProblemException(422, 'validation_failed', { detail: 'This catalog entry carries no sha256 checksum; the download was refused.' });
    }
    const cfg = await this.remoteConfig();
    const body = await this.fetchRemote(item.download_url, this.remoteSecret(cfg), 5 * 1024 * 1024, cfg.catalog_url);
    if (createHash('sha256').update(body).digest('hex') !== item.checksum_sha256) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The downloaded package checksum does not match the catalog; it was refused.' });
    }
    return this.installPackage({ buffer: body, size: body.length }, { reason: b.reason });
  }
  /** Full delete of the remote catalog config: the settings row itself is deleted. */
  async deleteRemoteCatalog(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const cur = await this.remoteConfig();
    const rows = await this.door.queryRows<{ j: { deleted: boolean; row_deleted: boolean } }[]>(Prisma.sql`
      SELECT admin_delete_marketplace_setting('marketplace.remote_catalog'::text, ${b.reason}::text, ${cur.version}::int) AS j`);
    return rows[0]?.j ?? { deleted: true, row_deleted: false };
  }
  // ---- Native Stripe/PayPal payments (packages 34 + part of 41) ----
  // Keys are entered on the Settings screen, sealed with the same envelope as
  // the remote catalog secret, live-tested before enabling (the tested
  // fingerprint is binding on save), and never returned. Checkout creates the
  // licence record; the signed webhook marks it paid through the one outbox;
  // a mapped package cannot install until entitled. OFF by default.
  private sealPaymentSecret(scope: string, value: string): string {
    return value ? encryptSecret(this.remoteKey(), scope, Buffer.from(value, 'utf8')) : '';
  }
  private openPaymentSecret(scope: string, enc: string): string {
    if (!enc) return '';
    try { return decryptSecret(this.remoteKey(), scope, enc).toString('utf8'); } catch { return ''; }
  }
  private async paymentsConfig(webhookPath = false): Promise<PaymentsConfig> {
    const rows = webhookPath
      ? await this.door.queryRows<{ j: PaymentsConfig }[]>`SELECT marketplace_payments_webhook_json() AS j`
      : await this.door.queryRows<{ j: PaymentsConfig }[]>`SELECT marketplace_payments_json() AS j`;
    const j = rows[0]?.j ?? ({} as PaymentsConfig);
    return { enabled: j.enabled === true, stripe: j.stripe ?? {}, paypal: j.paypal ?? {},
      mappings: Array.isArray(j.mappings) ? j.mappings : [], version: j.version ?? 0 };
  }
  private paymentSummary(cfg: PaymentsConfig) {
    return { enabled: cfg.enabled, version: cfg.version, mappings: cfg.mappings,
      stripe: { mode: cfg.stripe.mode ?? 'test', publishable_key: cfg.stripe.publishable_key ?? '',
        secret_configured: Boolean(cfg.stripe.secret_enc),
        webhook_configured: Boolean(cfg.stripe.webhook_secret_enc),
        fingerprint: cfg.stripe.fingerprint ?? null },
      paypal: { mode: cfg.paypal.mode ?? 'test', client_id: cfg.paypal.client_id ?? '',
        secret_configured: Boolean(cfg.paypal.secret_enc),
        webhook_id: cfg.paypal.webhook_id ?? '',
        fingerprint: cfg.paypal.fingerprint ?? null } };
  }
  /** GET /settings/marketplace/payments - presence + fingerprints only. */
  async getPayments() {
    await this.requireSystemAdmin();
    const cfg = await this.paymentsConfig();
    const rows = await this.door.queryRows<{ j: unknown[] }[]>`SELECT marketplace_payment_checkouts_json() AS j`;
    return { ...this.paymentSummary(cfg), checkouts: rows[0]?.j ?? [] };
  }
  private async paymentFetch(url: string, opts: { method: string; headers: Record<string, string>; body?: string }) {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new ProblemException(422, 'validation_failed', { detail: `Payment address refused: ${resolved.error}.` });
    const res = await requestPinnedHttpsBody(resolved.target,
      { method: opts.method, headers: opts.headers, body: opts.body, timeoutMs: 20_000, maxResponseBytes: 1024 * 1024 });
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(res.body.toString('utf8')) as Record<string, unknown>; } catch { /* non-JSON provider error */ }
    return { status: res.status, json };
  }
  private paypalBase(mode: string): string {
    return mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  }
  private async paypalToken(clientId: string, secret: string, mode: string): Promise<string> {
    const res = await this.paymentFetch(`${this.paypalBase(mode)}/v1/oauth2/token`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'grant_type=client_credentials' });
    const token = typeof res.json.access_token === 'string' ? res.json.access_token : '';
    if (res.status >= 300 || !token) {
      throw new ProblemException(422, 'validation_failed', { detail: `PayPal refused the credentials (${res.status}); payments were not enabled.` });
    }
    return token;
  }
  /** Live probe of a candidate config; returns the binding fingerprints. */
  private async probePayments(candidate: PaymentsConfig): Promise<{ stripe: string | null; paypal: string | null }> {
    const out: { stripe: string | null; paypal: string | null } = { stripe: null, paypal: null };
    const s = candidate.stripe;
    if (s.publishable_key || s.secret_enc || s.webhook_secret_enc) {
      const mode = s.mode === 'live' ? 'live' : 'test';
      const secret = this.openPaymentSecret('marketplace.payments.stripe', s.secret_enc ?? '');
      const webhook = this.openPaymentSecret('marketplace.payments.stripe.webhook', s.webhook_secret_enc ?? '');
      if (!s.publishable_key?.startsWith(`pk_${mode}_`) || isPlaceholderSecret(s.publishable_key)
        || !new RegExp(`^(sk|rk)_${mode}_`).test(secret) || isPlaceholderSecret(secret)
        || !webhook.startsWith('whsec_') || isPlaceholderSecret(webhook)) {
        throw new ProblemException(422, 'validation_failed', {
          detail: `Stripe ${mode} keys are missing, mismatched or placeholders; enter the real publishable key, secret key and webhook signing secret.` });
      }
      const res = await this.paymentFetch('https://api.stripe.com/v1/account', {
        method: 'GET', headers: { authorization: `Bearer ${secret}`, accept: 'application/json' } });
      if (res.status >= 300) {
        throw new ProblemException(422, 'validation_failed', { detail: `Stripe refused the secret key (${res.status}); payments were not enabled.` });
      }
      out.stripe = paymentFingerprint('stripe', mode, s.publishable_key, true, true);
    }
    const p = candidate.paypal;
    if (p.client_id || p.secret_enc || p.webhook_id) {
      const mode = p.mode === 'live' ? 'live' : 'test';
      const secret = this.openPaymentSecret('marketplace.payments.paypal', p.secret_enc ?? '');
      if (!p.client_id || isPlaceholderSecret(p.client_id) || isPlaceholderSecret(secret) || !p.webhook_id) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'PayPal client id, secret and webhook id are all required; placeholders are refused.' });
      }
      await this.paypalToken(p.client_id, secret, mode);
      out.paypal = paymentFingerprint('paypal', mode, p.client_id, true, true);
    }
    return out;
  }
  private paymentsCandidate(cur: PaymentsConfig, raw: unknown): { cfg: PaymentsConfig; reason: string;
    tested: { stripe?: string; paypal?: string } } {
    const b = parse(z.object({
      enabled: z.boolean().default(false),
      stripe: z.object({ mode: z.enum(['test', 'live']).default('test'),
        publishable_key: z.string().trim().max(200).default(''),
        secret: z.string().trim().max(500).optional(),
        webhook_secret: z.string().trim().max(500).optional(),
        clear: z.boolean().default(false) }).strict().default({ mode: 'test', publishable_key: '', clear: false }),
      paypal: z.object({ mode: z.enum(['test', 'live']).default('test'),
        client_id: z.string().trim().max(200).default(''),
        secret: z.string().trim().max(500).optional(),
        webhook_id: z.string().trim().max(200).default(''),
        clear: z.boolean().default(false) }).strict().default({ mode: 'test', client_id: '', webhook_id: '', clear: false }),
      mappings: z.array(z.object({ package_key: z.string().trim().max(80),
        stripe_price_id: z.string().trim().max(120).nullable().optional(),
        amount_minor: z.number().int(), currency: z.string().trim().max(3) }).strict()).max(200).default([]),
      tested_fingerprints: z.object({ stripe: z.string().max(64).optional(),
        paypal: z.string().max(64).optional() }).strict().optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const errors = validateMappings(b.mappings);
    if (errors.length) {
      throw new ProblemException(422, 'validation_failed', { detail: `Payment mapping conflict: ${errors.join('; ')}.` });
    }
    const cfg: PaymentsConfig = { enabled: b.enabled, version: cur.version, mappings: b.mappings,
      stripe: b.stripe.clear ? {} : { mode: b.stripe.mode, publishable_key: b.stripe.publishable_key,
        secret_enc: b.stripe.secret ? this.sealPaymentSecret('marketplace.payments.stripe', b.stripe.secret) : (cur.stripe.secret_enc ?? ''),
        webhook_secret_enc: b.stripe.webhook_secret
          ? this.sealPaymentSecret('marketplace.payments.stripe.webhook', b.stripe.webhook_secret)
          : (cur.stripe.webhook_secret_enc ?? '') },
      paypal: b.paypal.clear ? {} : { mode: b.paypal.mode, client_id: b.paypal.client_id,
        secret_enc: b.paypal.secret ? this.sealPaymentSecret('marketplace.payments.paypal', b.paypal.secret) : (cur.paypal.secret_enc ?? ''),
        webhook_id: b.paypal.webhook_id } };
    return { cfg, reason: b.reason, tested: b.tested_fingerprints ?? {} };
  }
  /** POST /settings/marketplace/payments/test - live probe, binding fingerprint out. */
  async testPayments(raw: unknown) {
    await this.requireSystemAdmin();
    const cur = await this.paymentsConfig();
    const { cfg } = this.paymentsCandidate(cur, { ...(raw as object), reason: 'payment connection test' });
    const fingerprints = await this.probePayments(cfg);
    if (!fingerprints.stripe && !fingerprints.paypal) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Enter Stripe or PayPal credentials to test.' });
    }
    return { ok: true, fingerprints };
  }
  /** PUT /settings/marketplace/payments - enabling requires the tested fingerprint. */
  async savePayments(raw: unknown) {
    await this.requireSystemAdmin();
    const cur = await this.paymentsConfig();
    const { cfg, reason, tested } = this.paymentsCandidate(cur, raw);
    const fingerprints = await this.probePayments(cfg);
    if (cfg.enabled) {
      if (!fingerprints.stripe && !fingerprints.paypal) {
        throw new ProblemException(422, 'validation_failed', { detail: 'Configure Stripe or PayPal before enabling payments.' });
      }
      if ((fingerprints.stripe && tested.stripe !== fingerprints.stripe)
        || (fingerprints.paypal && tested.paypal !== fingerprints.paypal)) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'Run the payment connection test for this exact configuration first; its fingerprint is binding on save.' });
      }
    }
    cfg.stripe.fingerprint = fingerprints.stripe;
    cfg.paypal.fingerprint = fingerprints.paypal;
    const value = { enabled: cfg.enabled, stripe: cfg.stripe, paypal: cfg.paypal, mappings: cfg.mappings };
    const rows = await this.door.queryRows<{ j: { version: number } }[]>(Prisma.sql`
      SELECT admin_save_marketplace_payments(${JSON.stringify(value)}::jsonb, ${reason}::text, ${cur.version}::int) AS j`);
    return { ...this.paymentSummary({ ...cfg, version: rows[0]?.j.version ?? cur.version + 1 }) };
  }
  /** DELETE /settings/marketplace/payments - the settings row is deleted, secrets with it. */
  async deletePayments(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const cur = await this.paymentsConfig();
    const rows = await this.door.queryRows<{ j: { deleted: boolean; row_deleted: boolean } }[]>(Prisma.sql`
      SELECT admin_delete_marketplace_setting('marketplace.payments'::text, ${b.reason}::text, ${cur.version}::int) AS j`);
    return rows[0]?.j ?? { deleted: true, row_deleted: false };
  }
  private async requireEntitlement(packageKey: string): Promise<void> {
    const cfg = await this.paymentsConfig().catch(() => null);
    if (!cfg?.mappings.some((m) => m.package_key === packageKey)) return;
    const rows = await this.door.queryRows<{ ok: boolean }[]>(Prisma.sql`
      SELECT marketplace_payment_entitled(${packageKey}::text) AS ok`);
    if (!rows[0]?.ok) {
      throw new ProblemException(422, 'validation_failed', {
        detail: `Package ${packageKey} is paid: complete a Stripe or PayPal checkout for it before installing.` });
    }
  }
  /** POST /settings/marketplace/payments/checkout - create a Stripe/PayPal checkout. */
  async createPaymentCheckout(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ provider: z.enum(['stripe', 'paypal']),
      package_key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/),
      success_url: z.string().trim().max(500), cancel_url: z.string().trim().max(500) }).strict(), raw);
    if (!b.success_url.startsWith('https://') || !b.cancel_url.startsWith('https://')) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Success and cancel URLs must be https.' });
    }
    const cfg = await this.paymentsConfig();
    if (!cfg.enabled) throw new ProblemException(422, 'validation_failed', { detail: 'Marketplace payments are off. Enable them in Settings first.' });
    const mapping = cfg.mappings.find((m) => m.package_key === b.package_key);
    if (!mapping) throw new ProblemException(422, 'validation_failed', { detail: `No payment mapping for package ${b.package_key}.` });
    const made = await this.door.queryRows<{ j: { id: string } }[]>(Prisma.sql`
      SELECT marketplace_payment_checkout_create(${b.provider}::text, ${b.package_key}::text,
        ${mapping.amount_minor}::int, ${mapping.currency}::text) AS j`);
    const checkoutId = made[0]!.j.id;
    if (b.provider === 'stripe') {
      const secret = this.openPaymentSecret('marketplace.payments.stripe', cfg.stripe.secret_enc ?? '');
      const res = await this.paymentFetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/x-www-form-urlencoded',
          'idempotency-key': checkoutId, accept: 'application/json' },
        body: stripeCheckoutForm({ packageKey: b.package_key, checkoutId, priceId: mapping.stripe_price_id,
          amountMinor: mapping.amount_minor, currency: mapping.currency,
          successUrl: b.success_url, cancelUrl: b.cancel_url }) });
      if (res.status >= 300 || typeof res.json.url !== 'string') {
        throw new ProblemException(422, 'validation_failed', { detail: `Stripe refused the checkout (${res.status}).` });
      }
      await this.door.queryRows(Prisma.sql`
        SELECT marketplace_payment_checkout_attach(${checkoutId}::uuid, ${String(res.json.id)}::text, ${null}::text) AS j`);
      return { checkout_id: checkoutId, provider: 'stripe', approve_url: res.json.url };
    }
    const token = await this.paypalToken(cfg.paypal.client_id ?? '',
      this.openPaymentSecret('marketplace.payments.paypal', cfg.paypal.secret_enc ?? ''), cfg.paypal.mode ?? 'test');
    const res = await this.paymentFetch(`${this.paypalBase(cfg.paypal.mode ?? 'test')}/v2/checkout/orders`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'paypal-request-id': checkoutId, accept: 'application/json' },
      body: JSON.stringify(paypalOrderBody({ packageKey: b.package_key, checkoutId,
        amountMinor: mapping.amount_minor, currency: mapping.currency,
        returnUrl: b.success_url, cancelUrl: b.cancel_url })) });
    const links = Array.isArray(res.json.links) ? res.json.links as { rel?: string; href?: string }[] : [];
    const approve = links.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href;
    if (res.status >= 300 || !approve) {
      throw new ProblemException(422, 'validation_failed', { detail: `PayPal refused the order (${res.status}).` });
    }
    await this.door.queryRows(Prisma.sql`
      SELECT marketplace_payment_checkout_attach(${checkoutId}::uuid, ${String(res.json.id)}::text, ${null}::text) AS j`);
    return { checkout_id: checkoutId, provider: 'paypal', approve_url: approve };
  }
  private async applyPaymentEvent(provider: 'stripe' | 'paypal', ev: MappedPaymentEvent) {
    if (ev.kind === 'ignored' || ev.kind === 'approved') return { status: ev.kind };
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT marketplace_payment_event_apply(${provider}::text, ${ev.eventId}::text, ${ev.kind}::text,
        ${ev.checkoutRef}::text, ${ev.providerRef}::text, ${ev.paymentRef}::text,
        ${ev.amountMinor}::int, ${ev.currency}::text) AS j`);
    return rows[0]?.j ?? { status: 'unknown' };
  }
  /** Capture an approved PayPal order (admin return path and webhook share it). */
  async capturePayPalOrder(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ order_id: z.string().trim().min(5).max(64) }).strict(), raw);
    return this.capturePayPal(b.order_id);
  }
  private async capturePayPal(orderId: string) {
    const cfg = await this.paymentsConfig(true);
    const token = await this.paypalToken(cfg.paypal.client_id ?? '',
      this.openPaymentSecret('marketplace.payments.paypal', cfg.paypal.secret_enc ?? ''), cfg.paypal.mode ?? 'test');
    const res = await this.paymentFetch(
      `${this.paypalBase(cfg.paypal.mode ?? 'test')}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' }, body: '{}' });
    const units = Array.isArray(res.json.purchase_units) ? res.json.purchase_units as Record<string, any>[] : []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const capture = units[0]?.payments?.captures?.[0] as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (res.status >= 300 || !capture?.id) {
      throw new ProblemException(422, 'validation_failed', { detail: `PayPal capture failed (${res.status}).` });
    }
    const ev = mapPayPalEvent({ id: `capture:${String(capture.id)}`, event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: { ...capture, custom_id: capture.custom_id ?? units[0]?.custom_id ?? null } });
    return this.applyPaymentEvent('paypal', { ...ev, providerRef: orderId });
  }
  /** POST /settings/marketplace/payments/refund - refund a paid checkout at the provider. */
  async refundPayment(raw: unknown) {
    await this.requireSystemAdmin();
    const b = parse(z.object({ checkout_id: z.string().uuid(),
      amount_minor: z.number().int().positive().optional(),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const cfg = await this.paymentsConfig();
    const list = await this.door.queryRows<{ j: Record<string, any>[] }[]>`SELECT marketplace_payment_checkouts_json() AS j`; // eslint-disable-line @typescript-eslint/no-explicit-any
    const c = (list[0]?.j ?? []).find((x) => x.id === b.checkout_id);
    if (!c || !['paid', 'partially_refunded'].includes(String(c.status)) || !c.payment_ref) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Only a paid checkout with a payment reference can be refunded.' });
    }
    const amount = b.amount_minor ?? (Number(c.amount_minor) - Number(c.refunded_minor ?? 0));
    if (amount <= 0 || amount > Number(c.amount_minor) - Number(c.refunded_minor ?? 0)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Refund amount exceeds the refundable balance.' });
    }
    let refundId = '';
    if (c.provider === 'stripe') {
      const secret = this.openPaymentSecret('marketplace.payments.stripe', cfg.stripe.secret_enc ?? '');
      const form = new URLSearchParams({ payment_intent: String(c.payment_ref), amount: String(amount) });
      const res = await this.paymentFetch('https://api.stripe.com/v1/refunds', {
        method: 'POST', headers: { authorization: `Bearer ${secret}`,
          'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString() });
      if (res.status >= 300 || typeof res.json.id !== 'string') {
        throw new ProblemException(422, 'validation_failed', { detail: `Stripe refused the refund (${res.status}).` });
      }
      refundId = res.json.id;
    } else {
      const token = await this.paypalToken(cfg.paypal.client_id ?? '',
        this.openPaymentSecret('marketplace.payments.paypal', cfg.paypal.secret_enc ?? ''), cfg.paypal.mode ?? 'test');
      const res = await this.paymentFetch(
        `${this.paypalBase(cfg.paypal.mode ?? 'test')}/v2/payments/captures/${encodeURIComponent(String(c.payment_ref))}/refund`,
        { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ amount: { value: paypalAmount(amount, String(c.currency)), currency_code: String(c.currency) },
            note_to_payer: b.reason.slice(0, 255) }) });
      if (res.status >= 300 || typeof res.json.id !== 'string') {
        throw new ProblemException(422, 'validation_failed', { detail: `PayPal refused the refund (${res.status}).` });
      }
      refundId = res.json.id;
    }
    return this.applyPaymentEvent(c.provider as 'stripe' | 'paypal', {
      kind: 'refunded', eventId: `refund:${refundId}`, checkoutRef: b.checkout_id,
      providerRef: c.provider_ref ?? null, paymentRef: String(c.payment_ref),
      amountMinor: amount, currency: String(c.currency) });
  }
  /** Public Stripe webhook: HMAC over the raw body, then the outbox door. */
  async stripeWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    const cfg = await this.paymentsConfig(true);
    if (!cfg.enabled) return { status: 'ignored' };
    const secret = this.openPaymentSecret('marketplace.payments.stripe.webhook', cfg.stripe.webhook_secret_enc ?? '');
    if (!rawBody?.length || !verifyStripeSignature(rawBody, signature, secret)) {
      throw new ProblemException(401, 'unauthenticated', { detail: 'Bad Stripe webhook signature.' });
    }
    let event: Record<string, unknown>;
    try { event = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>; }
    catch { throw new ProblemException(400, 'validation_failed', { detail: 'Webhook body is not JSON.' }); }
    return this.applyPaymentEvent('stripe', mapStripeEvent(event));
  }
  /** Public PayPal webhook: verified through PayPal's verify-webhook-signature. */
  async paypalWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>) {
    const cfg = await this.paymentsConfig(true);
    if (!cfg.enabled) return { status: 'ignored' };
    let event: Record<string, unknown>;
    try { event = JSON.parse((rawBody ?? Buffer.alloc(0)).toString('utf8')) as Record<string, unknown>; }
    catch { throw new ProblemException(400, 'validation_failed', { detail: 'Webhook body is not JSON.' }); }
    const token = await this.paypalToken(cfg.paypal.client_id ?? '',
      this.openPaymentSecret('marketplace.payments.paypal', cfg.paypal.secret_enc ?? ''), cfg.paypal.mode ?? 'test');
    const res = await this.paymentFetch(`${this.paypalBase(cfg.paypal.mode ?? 'test')}/v1/notifications/verify-webhook-signature`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ auth_algo: headers['paypal-auth-algo'], cert_url: headers['paypal-cert-url'],
        transmission_id: headers['paypal-transmission-id'], transmission_sig: headers['paypal-transmission-sig'],
        transmission_time: headers['paypal-transmission-time'], webhook_id: cfg.paypal.webhook_id,
        webhook_event: event }) });
    if (res.json.verification_status !== 'SUCCESS') {
      throw new ProblemException(401, 'unauthenticated', { detail: 'Bad PayPal webhook signature.' });
    }
    const ev = mapPayPalEvent(event);
    if (ev.kind === 'approved' && ev.providerRef) return this.capturePayPal(ev.providerRef);
    return this.applyPaymentEvent('paypal', ev);
  }
  /** GET /settings/marketplace/packages/:key/translations - the live language pack, while enabled. */
  async packageTranslations(key: string) {
    const reg = await this.packages();
    const pkg = reg.items.find((x) => x.key === key && x.kind === 'language_pack' && x.enabled);
    if (!pkg) throw new ProblemException(404, 'not_found', { detail: 'This language pack is not installed or is off.' });
    return { code: pkg.payload.code, name: pkg.payload.name, dir: pkg.payload.dir, translations: pkg.payload.translations };
  }
}

/** The two payload shapes parsePackage can return, discriminated by kind so
 * narrowing on kind narrows the payload with it. */
interface CustomRegisterPayload {
  name_en: string; name_ar?: string | null | undefined;
  site_scoped: boolean; multiple_per_site: boolean;
}
interface LanguagePackPayload {
  code: string; name: string; dir: 'ltr' | 'rtl';
  translations: Record<string, string>;
}

interface PackagePayload {
  name_en?: string | undefined; name_ar?: string | null | undefined;
  site_scoped?: boolean | undefined; multiple_per_site?: boolean | undefined;
  code?: string | undefined; name?: string | undefined; dir?: 'ltr' | 'rtl' | undefined;
  translations?: Record<string, string> | undefined;
}

interface PackageRecord {
  key: string; kind: 'custom_register' | 'language_pack'; name_en: string; name_ar: string | null;
  version: string; enabled: boolean; register_key: string | null;
  payload: PackagePayload; installed_at: string;
}

const packageSchema = z.object({
  format: z.literal('sham-package/1'),
  key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/),
  kind: z.enum(['custom_register', 'language_pack']),
  name_en: z.string().trim().min(2).max(120),
  name_ar: z.string().trim().min(2).max(120).nullable().optional(),
  version: z.string().trim().regex(/^\d+\.\d+\.\d+$/),
  payload: z.record(z.string(), z.unknown()),
  checksum: z.string().trim().regex(/^[0-9a-f]{64}$/),
  signature: z.string().trim().min(80).max(120).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

/** SHA-256 over the canonical JSON of every package field except checksum and signature. */
export function packageChecksum(unsigned: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(unsigned), 'utf8').digest('hex');
}

/**
 * Parse and verify an uploaded package file. No code in a package is ever executed.
 * The SHA-256 checksum is integrity only - anyone can recompute it after tampering - so
 * source authenticity is the Ed25519 signature over the canonical JSON of every field
 * except the signature itself (checksum included), verified offline against the one
 * vendor public key entered and enabled in Settings (license.vendor_key, passed in by
 * the caller from activation_setting_json - the same key as signed licenses; there is
 * no server-environment or server-file fallback). While no such key is enabled there
 * is nothing to verify against and every new package is refused (fail closed for new
 * installs, never a kill-switch for packages already installed).
 */
export function parsePackage(
  file: { buffer: Buffer; size: number } | undefined,
  publicKeyPem: string | null,
) {
  if (!file?.buffer?.length) throw new ProblemException(422, 'validation_failed', { detail: 'Choose a package file (.json).' });
  if (file.size > 5 * 1024 * 1024) throw new ProblemException(413, 'validation_failed', { detail: 'The package file is larger than 5 MB.' });
  let raw: unknown;
  try { raw = JSON.parse(file.buffer.toString('utf8')); }
  catch { throw new ProblemException(422, 'validation_failed', { detail: 'The package file is not valid JSON.' }); }
  const pkg = parse(packageSchema, raw);
  // The checksum covers the whole package except checksum and signature - format, key,
  // kind, names, version and payload - so no field can be swapped unnoticed.
  const { checksum: _fileChecksum, signature: _fileSignature, ...unsigned } = raw as Record<string, unknown>;
  void _fileChecksum;
  void _fileSignature;
  if (packageChecksum(unsigned) !== pkg.checksum) {
    throw new ProblemException(422, 'validation_failed', { detail: 'The package checksum does not match the package; the file was refused.' });
  }
  if (!publicKeyPem || publicKeyPem.includes('PRIVATE KEY') || publicKeyPem.includes('REPLACE_WITH')) {
    throw new ProblemException(422, 'validation_failed', {
      detail: 'No enabled vendor public key is entered in Settings (license.vendor_key), so the package signature cannot be verified; the file was refused. Packages already installed keep working.',
    });
  }
  const signatureBytes = Buffer.from(pkg.signature, 'base64');
  let signatureOk: boolean;
  try {
    // Ed25519 verification itself is the only gate: a signature of any other
    // length simply does not verify (or throws, caught below) and is refused
    // by the same check - no user-controlled condition guards the verify call.
    signatureOk = verify(null, Buffer.from(canonicalJson({ ...unsigned, checksum: pkg.checksum }), 'utf8'),
      createPublicKey(publicKeyPem), signatureBytes);
  } catch { signatureOk = false; }
  if (!signatureOk) {
    throw new ProblemException(422, 'validation_failed', {
      detail: 'The package signature does not verify against the vendor public key; the file was refused.',
    });
  }
  if (pkg.kind === 'custom_register') {
    const p: CustomRegisterPayload = parse(z.object({
      name_en: z.string().trim().min(2).max(80), name_ar: z.string().trim().min(2).max(80).nullable().optional(),
      site_scoped: z.boolean().default(true), multiple_per_site: z.boolean().default(true),
    }).strict(), pkg.payload);
    return { ...pkg, kind: 'custom_register' as const, name_ar: pkg.name_ar ?? null, payload: p };
  }
  const p: LanguagePackPayload = parse(z.object({
    code: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
    name: z.string().trim().min(2).max(80), dir: z.enum(['ltr', 'rtl']).default('ltr'),
    translations: z.record(z.string().max(200), z.string().max(2000)),
  }).strict(), pkg.payload);
  const count = Object.keys(p.translations).length;
  if (count === 0 || count > 20000) throw new ProblemException(422, 'validation_failed', { detail: 'A language pack needs from 1 to 20000 translations.' });
  // Acceptance parity with the Activation language packs: Arabic and English are built in and
  // cannot be replaced by a file, prototype-polluting keys never reach the web bundle, and a
  // translation with unbalanced {{placeholders}} is refused before install, not at render time.
  if (p.code === 'en' || p.code === 'ar') {
    throw new ProblemException(422, 'validation_failed', { detail: 'Arabic and English are built in; a language pack needs another code.' });
  }
  const badKey = Object.keys(p.translations).find((k) => k === '__proto__' || k === 'constructor' || k === 'prototype');
  if (badKey) throw new ProblemException(422, 'validation_failed', { detail: `The translation key ${badKey} is not allowed.` });
  const badPlaceholder = Object.keys(p.translations).find(
    (k) => (p.translations[k]!.match(/\{\{/g) ?? []).length !== (p.translations[k]!.match(/\}\}/g) ?? []).length);
  if (badPlaceholder) {
    throw new ProblemException(422, 'validation_failed', { detail: `Unbalanced {{placeholders}} in: ${badPlaceholder}` });
  }
  return { ...pkg, kind: 'language_pack' as const, name_ar: pkg.name_ar ?? null, payload: p };
}
