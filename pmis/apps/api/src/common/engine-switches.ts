/**
 * Engine switches (registry keys engines.kill_switch, engines.dry_run and
 * engines.background_tick, declared in migration 9999999 with Arabic/English
 * labels). The background tick of every persisted surface reads them from
 * the database on each tick: kill switch on stops the tick, dry-run on
 * reports instead of writing, and a surface group named in
 * engines.background_tick.disabled_groups (or '*') never ticks. This
 * replaces the per-surface tick-disable environment flags
 * (AI48_TICK_DISABLED, PLC22_TICK_DISABLED).
 */
export interface BackgroundTickSettings {
  disabled_groups: string[];
}

export const BACKGROUND_TICK_DEFAULTS: BackgroundTickSettings = { disabled_groups: [] };

const GROUP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Validates a stored registry value; malformed entries are dropped, never trusted. */
export function parseBackgroundTickSettings(raw: unknown): BackgroundTickSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(r.disabled_groups) ? r.disabled_groups : [];
  const groups = list
    .filter((g): g is string => typeof g === 'string')
    .map((g) => g.trim())
    .filter((g) => g === '*' || GROUP_RE.test(g));
  return { disabled_groups: [...new Set(groups)].slice(0, 100) };
}

export function backgroundTickDisabled(settings: BackgroundTickSettings, group: string): boolean {
  return settings.disabled_groups.includes('*') || settings.disabled_groups.includes(group);
}
