/** Connect Mobile Jira surface (18): server summary labels ar/en; no secrets on device. */
export interface MobileJiraProvider { key: string; label_en: string; label_ar: string; operations: string[] }
export function mobileJiraProviders(summary: { providers?: MobileJiraProvider[] } | null | undefined): MobileJiraProvider[] {
  return (summary?.providers ?? []).filter((p) => p && typeof p.key === 'string');
}
export function mobileJiraLabel(p: MobileJiraProvider, locale: string): string {
  return locale.startsWith('ar') ? p.label_ar : p.label_en;
}
