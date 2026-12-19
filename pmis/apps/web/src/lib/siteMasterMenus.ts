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
  { key: "dismantle", en: "Dismantle", ar: "الفك" },
  { key: "om", en: "O&M", ar: "التشغيل والصيانة" },
];

/** The section key of the Master menu. It is the parent entry "Site Master" (the default view of /sites), not one of the sub-menus. */
export const SITE_MASTER_MASTER = 'master';

/**
 * The seven sub-menus shown under the Site Master entry and as the Site Hub scopes, in menu order: Design & Acquisition, SOW, CW, TE, HOTO, Dismantle and O&M.
 * Dismantle is project execution work inside the Site Hub, like CW: it has no independent register entry outside the Hub. Its columns and values come from the
 * same Site Master sections/rows endpoints as the other sub-menus, so a reader (the PMO included) sees only the values their grants allow: a register-owned
 * Dismantle value stays hidden without view on the dismantle module (site-master.service registerVisibility).
 */
export const SITE_MASTER_SUBMENUS = SITE_MASTER_NAV.filter((m) => m.key !== SITE_MASTER_MASTER);

/** One display name in the owner format of this file: a fixed key with its English and Arabic names. */
export type SiteHubName = { key: string; en: string; ar: string };

/**
 * The names an admin may set in Settings > Screens > Interface (`ui.features` section `site_hub`, key `names`): the Site Hub itself (`hub`) and its seven
 * sub-menus, in menu order, each in the same {key, en, ar} format as the menus above. These defaults are the names shown until an admin saves others;
 * the keys never change, so routes, scopes and saved views keep working whatever the names are.
 */
export const SITE_HUB_NAMES: SiteHubName[] = [{ key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' }, ...SITE_MASTER_SUBMENUS];

/** The saved name of the Hub or one sub-menu in the interface language; a missing or blank saved name falls back to the default above. */
export function siteHubName(names: readonly SiteHubName[] | undefined, key: string, ar: boolean): string {
  const saved = names?.find((n) => n.key === key);
  const dflt = SITE_HUB_NAMES.find((n) => n.key === key);
  return (ar ? saved?.ar?.trim() || dflt?.ar : saved?.en?.trim() || dflt?.en) ?? key;
}
