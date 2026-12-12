/**
 * Tier 0 of the ONE AI engine: the deterministic intent resolver (folded in
 * from the retired N-140 Ask stage A) plus a deterministic answer built only
 * from records already read under the caller's grants. Count/check/KPI/view/
 * report questions are answered here with no provider call and no key, so Ask
 * works before any provider is configured; free-form questions fall through
 * to the provider tier. Nothing here generates a query and nothing invents a
 * fact: the answer names exactly the records that were read, and the caller
 * returns them as the citations.
 */
export interface CountCondition { field: 'region_id' | 'overall_status'; operator: 'is'; value: string }

export type AskIntent =
  | { engine: 'kpi' }
  | { engine: 'count'; screen: 'sites'; conditions: CountCondition[] }
  | { engine: 'check' }
  | { engine: 'view'; name: string }
  | { engine: 'report'; term: string | null }
  | { engine: 'search'; term: string }
  | { engine: 'none' };

const KPI = /\b(kpi|kpis|sla|dashboard|indicator|indicators|performance|progress)\b|مؤشر|مؤشرات|الأداء|لوحة المتابعة|كيف الوضع|كيف الحال|وضع المشروع/i;
const VIEW = /\b(saved\s+)?views?\b|عرض محفوظ|عروض محفوظة|طريقة عرض|العروض/i;
const REPORT = /\b(weekly\s+)?(report|reports|pack|export)\b|\bweekly\b|تقرير|تقارير|تصدير|الأسبوعي/i;
const SITE_TOKEN = /\b([A-Z]{2,}-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/;
const QUESTION_WORDS = /\b(what|whats|show|find|get|list|tell|give|display|where|which|how many|is|are|the|me|about|on|of|for|please|weekly|saved|views?|reports?|pack|export)\b/gi;
const AR_PREFIX = /^(وش|شنو|ايش|شني|اعرض|أعرض|طلعلي|طلع|دور|دوّر|ابحث|فين|وين|كم|هل|عن|لي|من فضلك)+\s*/i;
const COUNT_WORD = /\b(how many|number of|count of)\b|كم عدد|كم موقع|عدد المواقع|عدد/i;
const SITE_WORD = /\bsite(s)?\b|موقع|مواقع/i;
const CHECK = /what looks wrong|anything wrong|what needs attention|looks? wrong|wrong this week|needs attention|ماذا يبدو|ما المشاكل|شنو المشاكل|وش المشاكل|ما الخطأ|وش الخلل|مشاكل هذا الأسبوع|ماذا يحتاج انتباه/i;
const REGION = /\bregion\s*(\d{1,2})\b|منطقة\s*(\d{1,2})/i;
const STATUSES: [RegExp, string][] = [
  [/not started|لم يبدأ|لم تبدأ/i, 'not_started'],
  [/in progress|ongoing|قيد التنفيذ|جارية/i, 'in_progress'],
  [/on hold|متوقفة|موقوفة/i, 'on_hold'],
  [/completed|done|finished|مكتملة|منجزة/i, 'completed'],
  [/cancelled|canceled|ملغاة|ملغية/i, 'cancelled'],
];

/** Strips every engine keyword and question word; what is left is the name or term the asker means. */
function remainder(q: string, ...res: RegExp[]): string {
  let s = ` ${q.trim()} `;
  for (const re of res) s = s.replace(new RegExp(re.source, 'gi'), ' ');
  s = s.replace(AR_PREFIX, ' ').replace(QUESTION_WORDS, ' ').replace(/["'؟?.,!]/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

export function resolveAsk(question: string): AskIntent {
  const q = question.trim();
  if (q.length < 2) return { engine: 'none' };
  const token = q.match(SITE_TOKEN)?.[1] ?? null;
  if (CHECK.test(q)) return { engine: 'check' };
  if (COUNT_WORD.test(q) && SITE_WORD.test(q)) {
    const conditions: CountCondition[] = [];
    const region = q.match(REGION);
    if (region) conditions.push({ field: 'region_id', operator: 'is', value: region[1] ?? region[2] ?? '' });
    for (const [re, status] of STATUSES) if (re.test(q)) conditions.push({ field: 'overall_status', operator: 'is', value: status });
    return { engine: 'count', screen: 'sites', conditions };
  }
  if (KPI.test(q)) return { engine: 'kpi' };
  if (VIEW.test(q)) {
    const name = remainder(q, VIEW, KPI, REPORT);
    return name ? { engine: 'view', name } : { engine: 'none' };
  }
  if (REPORT.test(q)) return { engine: 'report', term: token ?? (remainder(q, REPORT, VIEW, KPI) || null) };
  if (token) return { engine: 'search', term: token };
  const term = remainder(q);
  return term.length >= 2 ? { engine: 'search', term } : { engine: 'none' };
}

export interface DeterministicRecord { kind: string; id: string; display: string }

/**
 * A tier-0 answer for the explicit intents, or null to fall through to the
 * provider tier (search/none are free-form). The text only counts and names
 * the records that were read; `capped` says the read hit the record cap, so a
 * count is never presented as a total it is not.
 */
export function deterministicAnswer(
  intent: AskIntent,
  records: DeterministicRecord[],
  opts: { capped: boolean; lang: 'ar' | 'en' },
): string | null {
  if (intent.engine === 'search' || intent.engine === 'none') return null;
  const ar = opts.lang === 'ar';
  const names = records.slice(0, 20).map((r) => `- ${r.display} [${r.kind}:${r.id}]`);
  const more = records.length > 20 ? (ar ? `\n… و${records.length - 20} أخرى` : `\n… and ${records.length - 20} more`) : '';
  const capNote = opts.capped
    ? (ar ? ' (وصلت القراءة إلى الحد الأقصى للسجلات، فالعدد ليس إجمالياً نهائياً)' : ' (the read hit the record cap, so this is not a final total)')
    : '';
  if (intent.engine === 'count') {
    const head = ar
      ? `عدد السجلات المقروءة المطابقة: ${records.length}${capNote}.`
      : `Matching records read: ${records.length}${capNote}.`;
    return records.length ? `${head}\n${names.join('\n')}${more}` : head;
  }
  if (records.length === 0) {
    return ar
      ? 'لم تُقرأ سجلات مطابقة لهذا السؤال ضمن صلاحياتك، فلا توجد إجابة موثقة.'
      : 'No matching records were read within your permissions, so there is no sourced answer.';
  }
  const head = ar
    ? `بناءً على ${records.length} سجلاً مقروءاً${capNote}:`
    : `From ${records.length} record(s) read${capNote}:`;
  return `${head}\n${names.join('\n')}${more}`;
}

/**
 * Server-side citation check: citations are written [kind:id]; any citation
 * that does not name a record actually read is stripped, so an answer can
 * never cite what was not read. Returns the cleaned text and what was removed.
 */
export function verifyCitations(
  text: string,
  sources: { entity: string; id: string }[],
): { text: string; removed: string[] } {
  const allowed = new Set(sources.map((s) => `${s.entity}:${s.id}`));
  const removed: string[] = [];
  const cleaned = text.replace(/\[([a-z][a-z0-9_-]*):([^\]\s]+)\]/gi, (whole, kind: string, id: string) => {
    if (allowed.has(`${kind}:${id}`)) return whole;
    removed.push(whole);
    return '';
  }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, removed };
}

/** Citations for the Connect Ask answer door: labelled links into the system, one per record read. */
export function connectCitations(sources: { entity: string; id: string; display: string }[]): { href: string; label: string }[] {
  return sources.map((s) => ({ href: `/search?q=${encodeURIComponent(s.id)}`, label: s.display || `${s.entity} ${s.id}` }));
}
