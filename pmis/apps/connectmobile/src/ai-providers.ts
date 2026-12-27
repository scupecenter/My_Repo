/** Connect Mobile AI providers surface (25): catalogue labels ar/en from the server summary; no secrets on device. */
export interface MobileAiProvider { key: string; label_en: string; label_ar: string; operations: string[] }
export function mobileAiProviders(summary: { providers?: MobileAiProvider[] } | null | undefined): MobileAiProvider[] {
  return (summary?.providers ?? []).filter((p) => p && typeof p.key === 'string');
}
export function mobileAiProviderLabel(p: MobileAiProvider, locale: string): string {
  return locale.startsWith('ar') ? p.label_ar : p.label_en;
}
