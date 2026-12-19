import type { UiFeatures } from '@/api/uiFeatures';

/** The hint text of one register field (Settings > Interface > Field hint text), in the reader's language with the English text as the fallback; '' when none or off. */
export function fieldHint(fe: UiFeatures['field_hints'] | undefined, register: string, code: string, lang: string): string {
  if (!fe?.enabled) return '';
  const h = fe.items?.[`${register}.${code}`];
  if (!h) return '';
  return ((lang.startsWith('ar') ? h.ar : h.en) || h.en || h.ar || '').trim();
}
