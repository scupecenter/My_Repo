/**
 * N-140 "Ask" stage A (migration 3210): the deterministic intent resolver. A question maps onto exactly one existing
 * engine; nothing here generates a query, and an unmatched question answers 'none' (the honest "no reliable answer"
 * path renders the capability hints). Patterns are English and Arabic; the resolver is pure so the unit tests pin it.
 */
export interface CountCondition { field: 'region_id' | 'overall_status'; operator: 'is'; value: string }

export type AskIntent =
  | { engine: 'kpi' }
  | { engine: 'count'; screen: 'sites'; conditions: CountCondition[] }
  | { engine: 'check' }
  | { engine: 'digest' }
  | { engine: 'view'; name: string }
  | { engine: 'report'; term: string | null }
  | { engine: 'search'; term: string }
  | { engine: 'none' };

const KPI = /\b(kpi|kpis|sla|dashboard|indicator|indicators|performance|progress)\b|مؤشر|مؤشرات|الأداء|لوحة المتابعة|كيف الوضع|كيف الحال|وضع المشروع/i;
const VIEW = /\b(view|views)\b|عرض محفوظ|عروض محفوظة|طريقة عرض|العروض/i;
const REPORT = /\b(report|reports|pack|export|weekly)\b|تقرير|تقارير|تصدير|الأسبوعي/i;
const SITE_TOKEN = /\b([A-Za-z]{2,4}-?\d{2,6})\b/;
const AR_PREFIX = /^(وش|شنو|ايش|شني|اعرض|أعرض|طلعلي|طلع|دور|دوّر|ابحث|فين|وين|كم|هل|عن|لي|من فضلك)+\s*/i;
const COUNT_WORD = /\b(how many|number of|count of)\b|كم عدد|كم موقع|عدد المواقع|عدد/i;
const SITE_WORD = /\bsite(s)?\b|موقع|مواقع/i;
const DIGEST = /\b(digest|alert summary|alerts summary|what happened|happened this week|any alerts|latest alerts|notifications summary)\b|ملخص|موجز|آخر التنبيهات|اخر التنبيهات|تنبيهات الأسبوع|ماذا حدث/i;
const CHECK = /what looks wrong|anything wrong|what needs attention|looks? wrong|wrong this week|needs attention|ماذا يبدو|ما المشاكل|شنو المشاكل|وش المشاكل|ما الخطأ|وش الخلل|مشاكل هذا الأسبوع|ماذا يحتاج انتباه/i;
const REGION = /\bregion\s*(\d{1,2})\b|منطقة\s*(\d{1,2})/i;
const STATUSES: [RegExp, string][] = [
  [/not started|لم يبدأ|لم تبدأ/i, 'not_started'],
  [/in progress|ongoing|قيد التنفيذ|جارية/i, 'in_progress'],
  [/on hold|متوقفة|موقوفة/i, 'on_hold'],
  [/completed|done|finished|مكتملة|منجزة/i, 'completed'],
  [/cancelled|canceled|ملغاة|ملغية/i, 'cancelled'],
];

/** Strips the engine keywords and question words; what is left is the name or term the asker means. */
function remainder(q: string, ...res: RegExp[]): string {
  let s = ` ${q.trim()} `;
  // ISO-DEEP-E-PROB-14 (carried from stage A): strip every occurrence of every engine keyword, not only the first;
  // DIGEST joins the strip set so a digest phrase never leaks into a search term.
  for (const re of [...res, REPORT, VIEW, KPI, DIGEST, CHECK]) s = s.replace(new RegExp(re.source, 'gi'), ' ');
  s = s.replace(AR_PREFIX, '')
    .replace(/\b(what|whats|show|find|get|list|tell|give|display|where|which|how many|is|are|the|me|about|on|of|for|please)\b/gi, ' ')
    .replace(/["'؟?.,!]/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

export function resolveAsk(question: string): AskIntent {
  const q = question.trim();
  if (q.length < 2) return { engine: 'none' };
  const token = q.match(SITE_TOKEN)?.[1] ?? null;
  if (CHECK.test(q)) return { engine: 'check' };
  if (DIGEST.test(q)) return { engine: 'digest' };
  if (COUNT_WORD.test(q) && SITE_WORD.test(q)) {
    const conditions: CountCondition[] = [];
    const region = q.match(REGION);
    if (region) conditions.push({ field: 'region_id', operator: 'is', value: region[1] ?? region[2] ?? '' });
    for (const [re, status] of STATUSES) if (re.test(q)) conditions.push({ field: 'overall_status', operator: 'is', value: status });
    return { engine: 'count', screen: 'sites', conditions };
  }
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
