/** Connect Mobile mail surface (17+49): server summary labels ar/en; no secrets on device. */
export interface MobileMailProvider { key: string; label_en: string; label_ar: string; operations: string[] }
export function mobileMailProviders(summary: { providers?: MobileMailProvider[] } | null | undefined): MobileMailProvider[] {
  return (summary?.providers ?? []).filter((p) => p && typeof p.key === 'string');
}
export function mobileMailLabel(p: MobileMailProvider, locale: string): string {
  return locale.startsWith('ar') ? p.label_ar : p.label_en;
}
