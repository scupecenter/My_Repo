/**
 * N-140 "Ask" stage A (migration 3210): the deterministic intent resolver. A question maps onto exactly one existing
 * engine; nothing here generates a query, and an unmatched question answers 'none' (the honest "no reliable answer"
 * path renders the capability hints). Patterns are English and Arabic; the resolver is pure so the unit tests pin it.
 */
export type AskIntent =
  | { engine: 'kpi' }
  | { engine: 'view'; name: string }
  | { engine: 'report'; term: string | null }
  | { engine: 'search'; term: string }
  | { engine: 'none' };

const KPI = /\b(kpi|kpis|sla|dashboard|indicator|indicators|performance|progress)\b|مؤشر|مؤشرات|الأداء|لوحة المتابعة|كيف الوضع|كيف الحال|وضع المشروع/i;
const VIEW = /\b(view|views)\b|عرض محفوظ|عروض محفوظة|طريقة عرض|العروض/i;
const REPORT = /\b(report|reports|pack|export|weekly)\b|تقرير|تقارير|تصدير|الأسبوعي/i;
const SITE_TOKEN = /\b([A-Za-z]{2,4}-?\d{2,6})\b/;
const QUESTION_WORDS = /^(what|whats|show|find|get|list|tell|give|display|where|which|how many|is|are|the|me|about|on|of|for|please|\?)+/i;
const AR_PREFIX = /^(وش|شنو|ايش|شني|اعرض|أعرض|طلعلي|طلع|دور|دوّر|ابحث|فين|وين|كم|هل|عن|لي|من فضلك)+\s*/i;

/** Strips the engine keywords and question words; what is left is the name or term the asker means. */
function remainder(q: string, ...res: RegExp[]): string {
  let s = ` ${q.trim()} `;
  for (const re of res) s = s.replace(re, ' ');
  s = s.replace(AR_PREFIX, '').replace(QUESTION_WORDS, ' ').replace(/["'؟?.,!]/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

export function resolveAsk(question: string): AskIntent {
  const q = question.trim();
  if (q.length < 2) return { engine: 'none' };
  const token = q.match(SITE_TOKEN)?.[1] ?? null;
  if (KPI.test(q)) return { engine: 'kpi' };
  if (VIEW.test(q)) {
    const name = remainder(q, VIEW, KPI);
    return name ? { engine: 'view', name } : { engine: 'none' };
  }
  if (REPORT.test(q)) return { engine: 'report', term: token ?? (remainder(q, REPORT) || null) };
  if (token) return { engine: 'search', term: token };
  const term = remainder(q);
  return term.length >= 2 ? { engine: 'search', term } : { engine: 'none' };
}
