/**
 * Deep links to a single setting (C2-1: items "Deep links to a single setting" and
 * "Deep links to a single PMO setting", spec docs/spec/settings-deep-links.md).
 *
 * A link names one setting by its stable key from the central registry, never by its
 * label, so it survives a rename or a move between sections:
 *   /admin/settings/<group>/<section>#setting:<key>
 * The group and section in the path are the section the setting lives in today; the
 * key is the identity. PMO settings use the same scheme with keys in the `pmo.*`
 * namespace (for example `pmo.evm.thresholds`); the PMO group itself lands with S2-4,
 * the scheme and the registry entries are this PR.
 *
 * No new table: the stable identifier is the setting key itself. A link to a setting
 * the caller's role may not view shows the no-access notice and never the value.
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

/**
 * The deep link of one setting, or of its section when no key is given.
 * The link is absolute-path only; callers prepend the origin when copying.
 */
export function buildSettingDeepLink(group: string, section: string, key?: string): string {
  const base = `/admin/settings/${group}/${section}`;
  return key ? `${base}#${SETTING_HASH_PREFIX}${key}` : base;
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
