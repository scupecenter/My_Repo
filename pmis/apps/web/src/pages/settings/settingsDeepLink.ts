/**
 * Deep links to a single setting (C2-1, rebuilt on current main from #3924;
 * spec docs/spec/settings-deep-links.md).
 *
 * A link names one setting by its stable key, never by its label, so it
 * survives a rename or a move between sections:
 *   /admin/settings/<group>/<section>#setting:<key>
 * The group and section in the path are where the setting lives today; the
 * key is the identity. A whole section is itself addressable with the key
 * `<group>.<section>` (for example `alerts.policy`), which is what search
 * results and the settings hubs link to, and a section-less tab with its
 * tab key (for example `access`). PMO settings use the same scheme with
 * keys in the `pmo.*` namespace.
 *
 * No new table: the stable identifier is the setting key itself. A link to
 * a setting the caller's role may not view shows the no-access notice and
 * never the value (see SettingDeepLink.tsx).
 */

/** The hash prefix of a deep link to one setting. */
export const SETTING_HASH_PREFIX = 'setting:';

/** A setting key: lowercase, starts with a letter, letters/digits/dot/dash/underscore. */
const KEY_RE = /^[a-z][a-z0-9._-]{0,119}$/;

/** The namespace of PMO setting keys. */
export const PMO_KEY_PREFIX = 'pmo.';

export function isSettingKey(key: string): boolean {
  return KEY_RE.test(key);
}

/** True for a PMO setting key (`pmo.*`). */
export function isPmoSettingKey(key: string): boolean {
  return key.startsWith(PMO_KEY_PREFIX) && isSettingKey(key);
}

/** The deep-link key of a whole section (`alerts/policy` -> `alerts.policy`), or of a section-less tab. */
export function sectionSettingKey(tab: string, section?: string | null): string {
  return section ? `${tab}.${section}` : tab;
}

/**
 * The deep link of one setting, of its section when no key is given, or of
 * a section-less tab when `section` is null. Absolute-path only; callers
 * prepend the origin when copying.
 */
export function buildSettingDeepLink(group: string, section: string | null, key?: string): string {
  const base = section ? `/admin/settings/${group}/${section}` : `/admin/settings/${group}`;
  const k = key ?? sectionSettingKey(group, section);
  return `${base}#${SETTING_HASH_PREFIX}${k}`;
}

/** The deep link of a section id as the hubs name it: `sla/rules`, or `access` for a section-less tab. */
export function deepLinkForSectionId(id: string): string {
  const [tab, section] = id.split('/');
  return buildSettingDeepLink(tab!, section ?? null);
}

/**
 * The same settings path with its section deep-link hash added, for hub
 * entries that already carry a path (the PMO areas). A path that already
 * has a hash, or is not a settings section path, is returned unchanged, so
 * every existing link keeps working exactly as it did.
 */
export function withSettingHash(path: string): string {
  if (path.includes('#')) return path;
  const m = /^\/admin\/settings\/([a-z][a-z0-9-]*)(?:\/([a-z][a-z0-9-]*))?(\?.*)?$/.exec(path);
  if (!m) return path;
  const [, tab, section, query] = m;
  return `${path.split('?')[0]}${query ?? ''}#${SETTING_HASH_PREFIX}${sectionSettingKey(tab!, section ?? null)}`;
}

/** The setting key of a URL hash (`#setting:<key>`), or null when it is not one. */
export function parseSettingHash(hash: string): string | null {
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!h.startsWith(SETTING_HASH_PREFIX)) return null;
  const key = h.slice(SETTING_HASH_PREFIX.length);
  return isSettingKey(key) ? key : null;
}

/** The DOM selector of the row of one setting key (rows carry `data-setting-key`). */
export function settingRowSelector(key: string): string {
  return `[data-setting-key="${key}"]`;
}

/** A stable test id for the copy-link button of one setting row. */
export function settingCopyTestId(key: string): string {
  return `setting-copy-link-${key.replace(/[^a-z0-9]+/gi, '-')}`;
}
