/**
 * The settings_changed event contract (one orchestration intake): every write
 * through the settings engine emits exactly one event named settings_changed
 * from source "settings", with the key+scope as subject and a dedupe key that
 * collapses repeats of the same key+scope inside one minute. Consumers
 * (automation flows, engine registry health, cache invalidation) subscribe to
 * this one event instead of polling settings or re-reading on a timer.
 */
export const SETTINGS_CHANGED_EVENT = "settings_changed";
export const SETTINGS_CHANGED_SOURCE = "settings";

export function settingsChangedSubject(key: string, scope: string): string {
  return `${key}@${scope}`;
}

export function settingsChangedDedupe(key: string, scope: string, nowMs: number): string {
  const minute = Math.floor(nowMs / 60000);
  return `settings_changed:${key}:${scope}:${minute}`;
}
