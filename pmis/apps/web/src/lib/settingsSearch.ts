import { SETTINGS_TABS } from './settingsTabs';

/**
 * SL-1 (Settings search, also the Settings part of UX-1): one catalogue of every Settings destination, searched by the
 * Settings page box and by the command bar. Entries come from SETTINGS_TABS (the same data the tabs render), so a new
 * tab or section is searchable the moment it exists. Admin-only sections are hidden from people who are not System
 * Admins, exactly like the tab navigation; Basic mode hides nothing here on purpose (the tab comment: the search
 * still finds an advanced tab).
 */
export interface SettingsSearchEntry {
  /** `tab:<key>` for a tab, `sec:<tab>/<key>` for a section, `page:all` for the index. */
  id: string;
  to: string;
  /** i18n key of the entry name. */
  titleKey: string;
  /** i18n key of the tab the entry sits in (sections only). */
  tabKey?: string;
  adminOnly?: boolean;
  /** Extra words (either language) that should find this entry. */
  keywords: string[];
}

/** Old names and everyday words for the places people look for. Keyed by the entry id. */
const KEYWORDS: Readonly<Record<string, string[]>> = {
  'page:all': ['index', 'home', 'overview', 'فهرس', 'كل', 'الإعدادات'],
  'tab:sla': ['deadline', 'due', 'working days', 'مواعيد', 'مدة', 'أيام عمل'],
  'sec:sla/calendar': ['holiday', 'holidays', 'weekend', 'vacation', 'عطلة', 'عطلات', 'إجازة', 'نهاية الأسبوع'],
  'sec:sla/weights': ['weight', 'progress', 'percent', 'أوزان', 'وزن', 'نسبة'],
  'tab:workflow': ['flow', 'steps', 'approval', 'سير العمل', 'خطوات', 'اعتماد'],
  'sec:workflow/columns': ['master columns', 'site columns', 'fields', 'أعمدة', 'حقول'],
  'sec:workflow/editor': ['studio', 'milestones', 'gates', 'مراحل', 'بوابات'],
  'sec:workflow/board': ['kanban', 'wip', 'كانبان', 'لوحة'],
  'tab:registers': ['register', 'logs', 'سجلات', 'قيود'],
  'sec:registers/lists': ['ddl', 'dropdown', 'drop-down', 'options', 'choices', 'قوائم', 'قائمة منسدلة', 'خيارات'],
  'sec:registers/custom': ['custom register', 'new register', 'سجل مخصص', 'سجل جديد'],
  'sec:registers/recycle': ['deleted', 'trash', 'bin', 'محذوفات', 'سلة'],
  'tab:documents': ['document', 'files', 'مستندات', 'وثائق', 'ملفات'],
  'sec:documents/forms': ['template', 'form', 'نماذج', 'نموذج', 'قالب'],
  'sec:documents/numbering': ['sequence', 'numbering', 'numbers', 'ترقيم', 'تسلسل'],
  'tab:data': ['import', 'export', 'upload', 'download', 'استيراد', 'تصدير', 'رفع', 'تنزيل'],
  'sec:data/imports': ['excel', 'upload', 'batch', 'إكسل', 'رفع'],
  'sec:data/export': ['scheduled export', 'mail export', 'تصدير مجدول'],
  'sec:data/reset': ['wipe', 'erase', 'delete all', 'مسح', 'إعادة ضبط'],
  'sec:data/training': ['demo', 'practice', 'تدريب', 'تجريبي'],
  'tab:alerts': ['notification', 'notifications', 'mail', 'email', 'إشعارات', 'تنبيهات', 'بريد'],
  'sec:alerts/policy': ['notify', 'digest', 'إشعار', 'تنبيه'],
  'sec:alerts/mail': ['email', 'smtp', 'بريد', 'ايميل'],
  'sec:alerts/push': ['web push', 'browser', 'إشعارات المتصفح'],
  'tab:security': ['lock', 'password', 'access', 'أمان', 'قفل', 'كلمة المرور'],
  'sec:security/passkeys': ['passkey', 'fido', 'مفتاح مرور'],
  'tab:screens': ['display', 'view', 'layout', 'theme', 'شاشات', 'عرض', 'مظهر'],
  'sec:screens/tables': ['density', 'font size', 'columns', 'كثافة', 'خط', 'جداول'],
  'sec:screens/motion': ['animation', 'animations', 'حركة', 'حركات'],
  'sec:screens/login': ['sign in', 'signin', 'login page', 'تسجيل الدخول'],
  'sec:screens/map': ['map', 'pins', 'خريطة', 'دبابيس'],
  'sec:screens/field-mode': ['field', 'pwa', 'mobile', 'ميداني', 'جوال'],
  'tab:access': ['users', 'roles', 'permissions', 'groups', 'مستخدمين', 'أدوار', 'صلاحيات', 'مجموعات'],
  'tab:identity': ['logo', 'brand', 'name', 'شعار', 'هوية', 'اسم النظام'],
};

let cache: SettingsSearchEntry[] | null = null;

/** Every searchable Settings destination: the index page, every tab and every section. */
export function settingsCatalog(): SettingsSearchEntry[] {
  if (cache) return cache;
  const out: SettingsSearchEntry[] = [{ id: 'page:all', to: '/admin/settings/all', titleKey: 'settings.tab_all', keywords: KEYWORDS['page:all'] ?? [] }];
  for (const tab of SETTINGS_TABS) {
    out.push({ id: `tab:${tab.key}`, to: `/admin/settings/${tab.key}`, titleKey: `settings.tab_${tab.key}`, keywords: KEYWORDS[`tab:${tab.key}`] ?? [] });
    for (const s of tab.sections) {
      out.push({ id: `sec:${tab.key}/${s.key}`, to: `/admin/settings/${tab.key}/${s.key}`, titleKey: `settings.section_${tab.key}_${s.key}`, tabKey: `settings.tab_${tab.key}`, adminOnly: s.adminOnly, keywords: KEYWORDS[`sec:${tab.key}/${s.key}`] ?? [] });
    }
  }
  cache = out;
  return out;
}

export interface SettingsHit {
  entry: SettingsSearchEntry;
  title: string;
  /** The tab name, shown under a section hit. */
  tab?: string;
}

/** Arabic presentation marks that should not decide a match. */
const AR_MARKS = /[ً-ْٰـ]/g;
const norm = (s: string): string => s.toLowerCase().replace(AR_MARKS, '').replace(/\s+/g, ' ').trim();

function score(entry: SettingsSearchEntry, title: string, tab: string | undefined, q: string): number | null {
  const nt = norm(title);
  if (nt.startsWith(q)) return 0;
  if (nt.includes(q)) return 1;
  if (tab && norm(tab).includes(q)) return 2;
  if (entry.keywords.some((k) => norm(k).includes(q))) return 3;
  return null;
}

/**
 * The destinations matching `term`, best first. `isAdmin` gates the admin-only sections the same way the tab
 * navigation does. Basic mode is not applied: the search is how a Basic-mode person reaches an advanced tab.
 */
export function searchSettings(term: string, t: (key: string) => string, opts: { isAdmin?: boolean; limit?: number } = {}): SettingsHit[] {
  const q = norm(term);
  if (!q) return [];
  const out: { hit: SettingsHit; s: number }[] = [];
  for (const entry of settingsCatalog()) {
    if (entry.adminOnly && !opts.isAdmin) continue;
    const title = t(entry.titleKey);
    const tab = entry.tabKey ? t(entry.tabKey) : undefined;
    const s = score(entry, title, tab, q);
    if (s !== null) out.push({ hit: { entry, title, tab }, s });
  }
  out.sort((a, b) => a.s - b.s || a.hit.title.localeCompare(b.hit.title));
  return out.slice(0, opts.limit ?? 8).map((x) => x.hit);
}
