
export function settingsChangedSubject(key: string, scope: string): string {
  return `${key}@${scope}`;
}

export function settingsChangedDedupe(key: string, scope: string, nowMs: number): string {
  const minute = Math.floor(nowMs / 60000);
  return `settings_changed:${key}:${scope}:${minute}`;
}
