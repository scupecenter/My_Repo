import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { MODULES } from '../permissions/catalogue';

type CardKind = 'module' | 'custom_register' | 'ui_feature' | 'module_switch';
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
}

/** Optional parts with a real on/off switch in the settings table. The catalogue reads the switch; the owning screen keeps the door. */
const MODULE_SWITCHES: readonly {
  key: string; setting: string; name_en: string; name_ar: string; summary_en: string; summary_ar: string;
  audience_en: string; audience_ar: string; link: string; right: Exclude<OwnerRight, null>;
}[] = [
  { key: 'weather', setting: 'weather.config', name_en: 'Weather overlay', name_ar: 'تراكب الطقس', summary_en: 'A weather forecast per site on the map and the site page.', summary_ar: 'توقّع الطقس لكل موقع على الخريطة وصفحة الموقع.', audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.', link: '/admin/settings/screens/weather', right: 'admin.settings:edit' },
  { key: 'ocr', setting: 'documents.ocr_enabled', name_en: 'Scanned-document text (OCR)', name_ar: 'قراءة نص المستندات الممسوحة (OCR)', summary_en: 'Reads the text of scanned documents so search finds them.', summary_ar: 'تقرأ نص المستندات الممسوحة ضوئيًّا ليجدها البحث.', audience_en: 'Everyone who searches documents.', audience_ar: 'كل من يبحث في المستندات.', link: '/admin/settings/documents/search', right: 'system_admin' },
  { key: 'outbound', setting: 'integrations.outbound_enabled', name_en: 'Outbound integrations', name_ar: 'التكاملات الصادرة', summary_en: 'Sends notices to outside systems (webhooks, Slack or Teams).', summary_ar: 'ترسل التنبيهات إلى الأنظمة الخارجية (webhooks وSlack وTeams).', audience_en: 'The connected outside systems.', audience_ar: 'الأنظمة الخارجية الموصولة.', link: '/admin/settings/alerts/outbound', right: 'admin.settings:edit' },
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

const human = (k: string): string => k.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** The setting keys and register keys each card's last change is read from (audit: entity_type 'setting' or 'register'). */
const SETTING_AUDIT_KEYS = ['ui.features', ...MODULE_SWITCHES.map((s) => s.setting)];

/**
 * FT-32 (contract 0.15.5071, spec `docs/specs/ft32-app-marketplace.md`): the App Marketplace (سوق الإضافات) catalogue. It merges the four sources
 * that already exist - the built-in module list (`permissions/catalogue.ts`), the custom registers (`register_definitions.is_custom`), the interface
 * features (`ui.features`) and the module switches of the settings table - into one list. It stores no state of its own (rule 1 of the spec): every
 * state is read live from the owner, and every card's edit right is the right the owning route itself checks (`fields` edit for custom registers,
 * `admin.settings` edit for the settings-table switches, System Admin for the OCR switch). The read needs View on admin.settings; a card the caller
 * may not change reads its owner right so the screen shows it read only with the reason (rule 3 of the spec). The last change comes from the audit
 * log (the owning routes already write it); a card never changed through its owner shows none.
 */
@Injectable()
export class MarketplaceService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/marketplace */
  async get(): Promise<{ cards: MarketplaceCard[]; counts: { total: number; on: number; off: number; restricted: number } }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const settingsEdit = await this.access.isAdmin('admin.settings', 'edit');
    const fieldsEdit = await this.access.isAdmin('fields', 'edit');
    const sysAdmin = await this.access.isSystemAdmin();
    const can = (right: Exclude<OwnerRight, null>): boolean =>
      right === 'system_admin' ? sysAdmin : right === 'fields:edit' ? fieldsEdit : settingsEdit;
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
        version: null, ...BUILT_IN, last_change: null, actions: m.actions,
      });
    }

    // 2. Custom registers: enabled is the live switch, is_active the hidden flag; a hidden or not-yet-enabled register reads off (the Custom registers screen owns both).
    const custom = await this.db.tx.$queryRaw<{ module_key: string; register_key: string; name_en: string; name_ar: string | null; enabled: boolean; is_active: boolean; version: number }[]>(Prisma.sql`
      SELECT module_key, register_key, name_en, name_ar, enabled, is_active, version FROM public.register_definitions WHERE is_custom ORDER BY sort_order, register_key`);
    for (const r of custom) {
      const live = r.enabled && r.is_active;
      cards.push({
        key: `register:${r.module_key}`, kind: 'custom_register', name_en: r.name_en, name_ar: r.name_ar?.trim() || null,
        summary_en: 'A custom register.', summary_ar: 'سجل مخصص.',
        state: live ? 'restricted' : 'off', gated: true, switchable: true, settings_link: '/admin/settings/registers/custom',
        can_edit: can('fields:edit'), owner_right: 'fields:edit',
        audience_en: 'People with a grant on its module.', audience_ar: 'من لديهم صلاحية على وحدته.',
        version: r.version, ...BUILT_IN, last_change: null, actions: null,
      });
    }

    // 3. Interface features (ui.features): one card per section; a section with an `enabled` flag reads it, every other section is on.
    const ui = (await this.db.tx.$queryRaw<{ j: { sections?: Record<string, Record<string, unknown>> | null; version?: number } }[]>(Prisma.sql`SELECT ui_features_json() AS j`))[0]?.j;
    for (const [section, value] of Object.entries(ui?.sections ?? {})) {
      const known = UI_FEATURES[section];
      const enabled = value && typeof value.enabled === 'boolean' ? value.enabled : true;
      cards.push({
        key: `ui:${section}`, kind: 'ui_feature', name_en: known?.name_en ?? human(section), name_ar: known?.name_ar ?? null,
        summary_en: known?.summary_en ?? null, summary_ar: known?.summary_ar ?? null,
        state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: '/admin/settings/screens/interface',
        can_edit: can('admin.settings:edit'), owner_right: 'admin.settings:edit',
        audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.',
        version: typeof ui?.version === 'number' ? ui.version : null, ...BUILT_IN, last_change: null, actions: null,
      });
    }

    // 4. Module switches of the settings table (all off by default until an admin turns them on).
    const rows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`
      SELECT key, value FROM public.settings WHERE key IN ('weather.config', 'documents.ocr_enabled', 'integrations.outbound_enabled')`);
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
        version, ...BUILT_IN, last_change: null, actions: null,
      });
    }

    // The last change of every card with an owner that writes audit: one query over the audit log (the owning routes already write the rows).
    const registerKeys = custom.map((r) => r.register_key);
    if (registerKeys.length || SETTING_AUDIT_KEYS.length) {
      const lastRows = await this.db.tx.$queryRaw<{ entity_type: string; entity_id: string; action: string; at: Date; by: string | null }[]>(Prisma.sql`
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
          : c.kind === 'module_switch' ? `setting:${MODULE_SWITCHES.find((s) => s.key === c.key.slice('switch:'.length))?.setting}`
          : null;
        if (auditKey) c.last_change = lastBy.get(auditKey) ?? null;
      }
    }

    const on = cards.filter((c) => c.state === 'on').length;
    const restricted = cards.filter((c) => c.state === 'restricted').length;
    return { cards, counts: { total: cards.length, on, off: cards.length - on - restricted, restricted } };
  }
}
