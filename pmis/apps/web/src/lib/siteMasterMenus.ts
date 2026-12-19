/**
 * The eight Site Master menus in menu order (names as the API sends them in `GET /site-master/sections`).
 * The `master` entry is a section key only (`/sites?section=master`): the sidebar shows it as the parent entry "Site Master", not as a sub-menu.
 */
export const SITE_MASTER_NAV: { key: string; en: string; ar: string }[] = [
  { key: "master", en: "Master", ar: "الماستر" },
  { key: "design_acq", en: "Design & Acquisition", ar: "التصميم والاستحواذ" },
  { key: "sow", en: "SOW", ar: "نطاق العمل" },
  { key: "cw", en: "CW", ar: "الأعمال المدنية" },
  { key: "te", en: "TE", ar: "التركيبات" },
  { key: "hoto", en: "HOTO", ar: "التسليم والإغلاق" },
  { key: "om", en: "O&M", ar: "التشغيل والصيانة" },
  { key: "dismantle", en: "Dismantle", ar: "الفك" },
];

/** The section key of the Master menu. It is the parent entry "Site Master" (the default view of /sites), not one of the sub-menus. */
export const SITE_MASTER_MASTER = 'master';

/**
 * The seven sub-menus shown under the Site Master entry and as the Site Hub scopes, in menu order: Design & Acquisition, SOW, CW, TE, HOTO, O&M and Dismantle seventh and last.
 * Dismantle is project execution work inside the Site Hub, like CW: it has no independent register entry outside the Hub. Its columns and values come from the
 * same Site Master sections/rows endpoints as the other sub-menus, so a reader (the PMO included) sees only the values their grants allow: a register-owned
 * Dismantle value stays hidden without view on the dismantle module (site-master.service registerVisibility).
 */
export const SITE_MASTER_SUBMENUS = SITE_MASTER_NAV.filter((m) => m.key !== SITE_MASTER_MASTER);

/** One display name in the owner format of this file: a fixed key with its English and Arabic names. */
export type SiteHubName = { key: string; en: string; ar: string };

/**
 * The names an admin may set in Settings > Screens > Interface (`ui.features` section `site_hub`, key `names`): the Site Hub itself (`hub`, never
 * deletable) and its sub-menus, in menu order, each in the same {key, en, ar} format as the menus above. An admin may rename any of them (1 to 60
 * characters, unique in each language), delete a sub-menu row (its entry leaves the sidebar and the Hub scopes; its data and direct route stay) and
 * add a custom sub-menu row (a new key, opening the Hub). These defaults are the names shown until an admin saves others; a built-in key never
 * changes, so routes, scopes and saved views keep working whatever the names are.
 */
export const SITE_HUB_NAMES: SiteHubName[] = [{ key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' }, ...SITE_MASTER_SUBMENUS];

/** The saved name of the Hub or one sub-menu in the interface language; a missing or blank saved name falls back to the default above. */
export function siteHubName(names: readonly SiteHubName[] | undefined, key: string, ar: boolean): string {
  const saved = names?.find((n) => n.key === key);
  const dflt = SITE_HUB_NAMES.find((n) => n.key === key);
  return (ar ? saved?.ar?.trim() || dflt?.ar : saved?.en?.trim() || dflt?.en) ?? key;
}

/**
 * The sub-menus actually shown, in saved order: the saved name rows (built-in and admin-added, minus the Hub itself and minus any row the admin
 * deleted), or the seven defaults when nothing is saved. A custom row has no Site Master section of its own: it opens the Hub.
 */
export function siteHubSubmenus(names: readonly SiteHubName[] | undefined): SiteHubName[] {
  if (!names?.length) return [...SITE_MASTER_SUBMENUS];
  return names.filter((n) => n.key !== 'hub');
}

/** True for one of the seven built-in sub-menu keys (each has its own Site Master section); false for an admin-added custom row. */
export function isSiteHubBuiltin(key: string): boolean {
  return SITE_MASTER_SUBMENUS.some((m) => m.key === key);
}

/**
 * PLAN14-08 settings catalogue for the Site Hub section of `ui.features` (Settings > Screens > Interface):
 * every option declares its owner, scope, its actual reader and the effect of disabling/removing it.
 * Dismantle is a sub-menu inside the project Site Hub like CW/TE — never a PMO register of its own.
 */
export type SiteHubSettingDecl = {
  key: string; owner: string; scope: string; input: string; default_value: unknown;
  priority: string; policy_version: string; reader: string; disable_effect: string;
};
const SITE_HUB_POLICY = 'ui.features value version (increments on every admin save; If-Match on save)';
export const SITE_HUB_SETTINGS_CATALOGUE: SiteHubSettingDecl[] = [
  { key: 'site_hub.names', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Interface > Site Hub: name rows (en/ar text fields, add/delete row)', default_value: 'hub + the seven sub-menus (Dismantle seventh)', priority: 'saved rows win over the built-in names; a deleted sub-menu row leaves the sidebar and Hub scopes, the hub row can never be deleted', policy_version: SITE_HUB_POLICY, reader: 'Sidebar + SiteHub via siteHubSubmenus()/siteHubName()', disable_effect: 'deleting a sub-menu row removes its sidebar entry and Hub scope only; its data, direct route and grants stay; the hub row itself cannot be deleted' },
  { key: 'site_hub.pinned', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Interface > Site Hub: pinned columns number field (0..6)', default_value: 2, priority: 'clamped to 0..6 at read; presentation only, grants decide what data exists', policy_version: SITE_HUB_POLICY, reader: 'SiteHub table (hub.pinned)', disable_effect: '0 pins no column; presentation only, never changes what a person may see' },
  { key: 'site_hub.scopes', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Interface > Site Hub: scope order controls', default_value: [], priority: 'saved order wins; unknown/deleted keys are dropped at read, missing keys follow in built-in order', policy_version: SITE_HUB_POLICY, reader: 'SiteHub scope filter order (hub.scopes)', disable_effect: 'empty list falls back to the built-in sub-menu order (Dismantle seventh, inside the project)' },
  { key: 'site_hub.default_scopes', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Interface > Site Hub: default scope checkboxes', default_value: [], priority: 'an explicit scope in the URL wins, then default_scopes, then every column', policy_version: SITE_HUB_POLICY, reader: 'SiteHub initial scope selection (hub.default_scopes)', disable_effect: 'empty list shows every column; no scope is hidden from an authorised reader' },
  { key: 'site_hub.hidden_cols', owner: 'System Admin', scope: 'system', input: 'Settings > Screens > Interface > Site Hub: hidden Master column checkboxes', default_value: [], priority: 'presentation only: a hidden column is still governed by its register grants and direct routes', policy_version: SITE_HUB_POLICY, reader: 'SiteHub Master columns (hub.hidden_cols)', disable_effect: 'empty list hides nothing; a listed column is presentation-hidden in the Hub only, its data and grants stay' },
];
