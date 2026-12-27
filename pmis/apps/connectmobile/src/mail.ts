/** Connect Mobile mail surface (17+49): server summary labels ar/en; no secrets on device. */
export interface MobileMailProvider { key: string; label_en: string; label_ar: string; operations: string[] }
export function mobileMailProviders(summary: { providers?: MobileMailProvider[] } | null | undefined): MobileMailProvider[] {
  return (summary?.providers ?? []).filter((p) => p && typeof p.key === 'string');
}
export function mobileMailLabel(p: MobileMailProvider, locale: string): string {
  return locale.startsWith('ar') ? p.label_ar : p.label_en;
}
export interface MobileMailRow { key: string; label: string; operations: string[] }
/** The rows the mobile mail screen renders from the server summary. */
export function mobileMailRows(
  summary: { providers?: MobileMailProvider[] } | null | undefined,
  locale: string,
): MobileMailRow[] {
  return mobileMailProviders(summary).map((p) => ({
    key: p.key, label: mobileMailLabel(p, locale), operations: p.operations ?? [],
  }));
}
