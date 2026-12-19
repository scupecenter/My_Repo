import { customDefinitionSchema, type CustomDefinition } from './report-custom.rules';
import { REPORTS } from './report-catalogue';

/**
 * Conversational Customized Reports (11721, AI-03.05-AI-03.17).
 * Deterministic Arabic/English interpretation over a structured definition.
 * The model never computes a number here; preview/citations/QC stay in the
 * Report Center custom engine. Ambiguity returns clarification options and
 * changes nothing, especially for "correct the number" (report vs data).
 */
export interface Clarification {
  code: 'report' | 'period' | 'scope' | 'metric' | 'formula' | 'report_or_data' | 'column';
  question_en: string;
  question_ar: string;
  options: { value: string; label_en: string; label_ar: string; effect_en: string; effect_ar: string }[];
}
export interface ConversationTurn {
  definition: CustomDefinition;
  changed: boolean;
  changes: string[];
  clarifications: Clarification[];
  assumptions: string[];
  data_change_intent: boolean;
}
const clone = (d: CustomDefinition): CustomDefinition => customDefinitionSchema.parse(JSON.parse(JSON.stringify(d)));
const has = (s: string, words: string[]) => words.some((w) => s.includes(w));
const REPORT_WORDS: Record<string, string[]> = {
  contractor_ranking: ['contractor', 'company ranking', 'مقاول', 'شركات'],
  site_portfolio: ['site portfolio', 'sites', 'site', 'مواقع', 'موقع', 'محفظة'],
  pmo_metrics: ['pmo metric', 'metrics dictionary', 'مقاييس', 'مؤشرات'],
  board_pack: ['board pack', 'board', 'مجلس الإدارة', 'حزمة مجلس'],
  procurement_status: ['procurement', 'purchases', 'مشتريات', 'توريد'],
  issues_overview: ['issues', 'issue', 'مشاكل', 'مشكلة', 'ملاحظات'],
  quality_inspections: ['quality inspection', 'inspections', 'فحص', 'فحوصات', 'جودة'],
  risk_register: ['risk', 'risks', 'مخاطر', 'خطر'],
  permits_hse: ['permit', 'hse', 'تصاريح', 'سلامة'],
  warehouse_stock: ['warehouse', 'stock', 'مخزن', 'مخزون'],
  equipment_status: ['equipment', 'tools', 'معدات', 'أدوات'],
  invoices_overview: ['invoice', 'invoices', 'فواتير', 'فاتورة'],
  advances_overview: ['advance', 'advances', 'سلف', 'سلفة'],
};
const GROUP_WORDS: [CustomDefinition['group_by'], string[]][] = [
  ['region', ['by region', 'group by region', 'حسب المنطقة', 'تجميع بالمنطقة']],
  ['record_type', ['by type', 'by record type', 'حسب النوع', 'تجميع بالنوع']],
  ['site_code', ['by site', 'حسب الموقع', 'تجميع بالموقع']],
  ['state', ['by state', 'by status', 'حسب الحالة', 'تجميع بالحالة']],
];
const COLUMN_WORDS: Record<string, string[]> = {
  site_code: ['site code', 'site id', 'رقم الموقع', 'كود الموقع'],
  state: ['state column', 'status column', 'عمود الحالة'],
  region: ['region column', 'عمود المنطقة'],
  record_type: ['type column', 'عمود النوع'],
  name: ['name column', 'عمود الاسم'],
  title: ['title column', 'عمود العنوان'],
  amount: ['amount', 'المبلغ', 'القيمة'],
  done: ['done', 'completed quantity', 'المنجز'],
  total: ['total column', 'عمود المجموع'],
};
function iso(d: Date): string { return d.toISOString().slice(0, 10); }
function periodFor(s: string, now: Date): CustomDefinition['period'] | null {
  const dates = [...s.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((m) => m[1]!);
  if (dates.length >= 2) return { from: dates[0], to: dates[1] };
  if (dates.length === 1) return { from: dates[0], to: dates[0] };
  const end = new Date(now); const start = new Date(now);
  if (has(s, ['last 7 days', 'past week', 'آخر 7 أيام', 'آخر أسبوع', 'الاسبوع الماضي', 'الأسبوع الماضي'])) {
    start.setUTCDate(start.getUTCDate() - 6); return { from: iso(start), to: iso(end) };
  }
  if (has(s, ['last 30 days', 'past month', 'last month', 'آخر 30 يوم', 'آخر شهر', 'الشهر الماضي'])) {
    start.setUTCDate(start.getUTCDate() - 29); return { from: iso(start), to: iso(end) };
  }
  if (has(s, ['this month', 'الشهر الحالي', 'هذا الشهر'])) {
    return { from: iso(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1))), to: iso(end) };
  }
  if (has(s, ['this year', 'السنة الحالية', 'هذا العام', 'هذه السنة'])) {
    return { from: `${end.getUTCFullYear()}-01-01`, to: iso(end) };
  }
  if (has(s, ['today', 'اليوم'])) return { from: iso(end), to: iso(end) };
  return null;
}
function clarification(code: Clarification['code']): Clarification {
  const all: Record<Clarification['code'], Clarification> = {
    report: { code, question_en: 'Which report should I build?', question_ar: 'أي تقرير أبني؟',
      options: REPORTS.slice(0, 6).map((r) => ({ value: r.key, label_en: r.title_en, label_ar: r.title_ar,
        effect_en: `Use ${r.key} as the source.`, effect_ar: `استخدام ${r.key} مصدرًا.` })) },
    period: { code, question_en: 'Which period?', question_ar: 'أي فترة؟', options: [
      { value: 'last_7_days', label_en: 'Last 7 days', label_ar: 'آخر 7 أيام', effect_en: 'Filter to the last week.', effect_ar: 'تصفية آخر أسبوع.' },
      { value: 'last_30_days', label_en: 'Last 30 days', label_ar: 'آخر 30 يومًا', effect_en: 'Filter to the last month.', effect_ar: 'تصفية آخر شهر.' },
      { value: 'all', label_en: 'All available', label_ar: 'كل المتاح', effect_en: 'No period filter.', effect_ar: 'دون تصفية فترة.' }] },
    scope: { code, question_en: 'Which scope?', question_ar: 'أي نطاق؟', options: [
      { value: 'my_scope', label_en: 'My permitted scope', label_ar: 'نطاقي المسموح', effect_en: 'Only records you may read.', effect_ar: 'السجلات التي يحق لك قراءتها فقط.' },
      { value: 'choose_region', label_en: 'Choose a region', label_ar: 'اختيار منطقة', effect_en: 'Narrow to one region.', effect_ar: 'تضييق إلى منطقة واحدة.' }] },
    metric: { code, question_en: 'Which metric definition?', question_ar: 'أي تعريف للمقياس؟', options: [
      { value: 'count', label_en: 'Record count', label_ar: 'عدد السجلات', effect_en: 'Count records.', effect_ar: 'عد السجلات.' },
      { value: 'sum', label_en: 'Sum of a numeric column', label_ar: 'مجموع عمود رقمي', effect_en: 'Sum values.', effect_ar: 'جمع القيم.' },
      { value: 'average', label_en: 'Average', label_ar: 'المتوسط', effect_en: 'Average values.', effect_ar: 'متوسط القيم.' }] },
    formula: { code, question_en: 'Which formula?', question_ar: 'أي صيغة؟', options: [
      { value: 'pct', label_en: 'Percentage', label_ar: 'نسبة مئوية', effect_en: 'Left divided by right as percent.', effect_ar: 'الأيسر مقسومًا على الأيمن كنسبة.' },
      { value: 'difference', label_en: 'Difference', label_ar: 'الفرق', effect_en: 'Left minus right.', effect_ar: 'الأيسر ناقص الأيمن.' },
      { value: 'ratio', label_en: 'Ratio', label_ar: 'النسبة', effect_en: 'Left divided by right.', effect_ar: 'الأيسر مقسومًا على الأيمن.' }] },
    report_or_data: { code, question_en: 'Do you mean correct the report display/formula, or propose correcting source data?',
      question_ar: 'هل تقصد تصحيح عرض التقرير/صيغته أم اقتراح تصحيح البيانات المصدر؟', options: [
      { value: 'report', label_en: 'Report display/formula', label_ar: 'عرض التقرير/الصيغة', effect_en: 'Changes definition only; no source record changes.', effect_ar: 'يغير التعريف فقط؛ لا تتغير سجلات المصدر.' },
      { value: 'data', label_en: 'Source data proposal', label_ar: 'اقتراح تعديل البيانات المصدر', effect_en: 'Creates a diff proposal only; approval and execution are separate.', effect_ar: 'ينشئ مقترح Diff فقط؛ الاعتماد والتنفيذ منفصلان.' }] },
    column: { code, question_en: 'Which column?', question_ar: 'أي عمود؟', options: Object.keys(COLUMN_WORDS).slice(0, 6).map((c) => ({
      value: c, label_en: c, label_ar: c, effect_en: `Use ${c}.`, effect_ar: `استخدام ${c}.` })) },
  };
  return all[code];
}
export function defaultConversationDefinition(reportKey = 'site_portfolio'): CustomDefinition {
  const def = REPORTS.find((r) => r.key === reportKey) ?? REPORTS[1]!;
  return customDefinitionSchema.parse({ report_key: def.key, title_en: def.title_en, title_ar: def.title_ar,
    kind: 'draft', columns: [], filters: [], group_by: def.group_by, aggregations: [],
    format: { view: def.default_view, decimals: 2, conditional: false, currency: '' },
    limit: 500, period: {}, scope: {}, parameters: {} });
}
export function applyConversationTurn(current: CustomDefinition, messageRaw: string, now = new Date()): ConversationTurn {
  const message = messageRaw.trim(); const s = message.toLowerCase();
  // Clarification option values are actionable turns, not just labels.
  const option = s.replace(/\s+/g, '_');
  if (['last_7_days', 'last_30_days', 'all', 'my_scope', 'count', 'sum', 'average'].includes(option)) {
    const def0 = clone(current); const changes0: string[] = [];
    if (option === 'last_7_days' || option === 'last_30_days') {
      def0.period = periodFor(option.replace(/_/g, ' '), now) ?? def0.period; changes0.push('period');
    } else if (option === 'all') { def0.period = {}; changes0.push('period:all'); }
    else if (option === 'my_scope') { def0.scope = {}; changes0.push('scope:my_permitted_scope'); }
    else if (option === 'count') { def0.aggregations = [{ column: 'count', fn: 'count' }]; changes0.push('aggregation:count'); }
    else {
      // A bare sum/average names no column: ask which metric instead of guessing one.
      const code = def0.columns.find((c) => c !== 'count');
      if (!code) {
        return { definition: customDefinitionSchema.parse(def0), changed: false, changes: [],
          clarifications: [clarification('metric')], assumptions: [], data_change_intent: false };
      }
      def0.aggregations = [{ column: code, fn: option === 'sum' ? 'sum' : 'avg' }];
      changes0.push(`aggregation:${option}:${code}`);
    }
    return { definition: customDefinitionSchema.parse(def0), changed: true, changes: changes0,
      clarifications: [], assumptions: [], data_change_intent: false };
  }
  if (['report', 'data'].includes(option) && has(s, ['report', 'data'])) {
    // A bare clarification answer is handled by the report_or_data flow below.
  }
  const def = clone(current); const changes: string[] = []; const assumptions: string[] = [];
  const clarifications: Clarification[] = [];
  const correctNumber = has(s, ['correct the number', 'fix the number', 'correct this figure', 'صحح الرقم', 'تصحيح الرقم', 'صلح الرقم']);
  if (correctNumber && !has(s, ['report display', 'formula', 'عرض التقرير', 'الصيغة', 'source data', 'البيانات المصدر'])) {
    return { definition: def, changed: false, changes, clarifications: [clarification('report_or_data')], assumptions, data_change_intent: false };
  }
  const dataIntent = has(s, ['source data', 'correct the data', 'fix the data', 'البيانات المصدر', 'صحح البيانات', 'تعديل البيانات']);
  if (dataIntent) {
    return { definition: def, changed: false, changes, clarifications: [], assumptions: ['Data changes are proposals only and need the separate propose/approve permissions.'], data_change_intent: true };
  }
  if (has(s, ['which report', 'أي تقرير']) || s === 'report' || s === 'تقرير') clarifications.push(clarification('report'));
  for (const [key, words] of Object.entries(REPORT_WORDS)) {
    if (has(s, words) && def.report_key !== key) {
      const r = REPORTS.find((x) => x.key === key)!;
      def.report_key = key; def.title_en = r.title_en; def.title_ar = r.title_ar; def.group_by = r.group_by;
      changes.push(`source:${key}`); break;
    }
  }
  const period = periodFor(s, now);
  if (period) { def.period = period; changes.push('period'); }
  else if (has(s, ['recent', 'lately', 'حديث', 'مؤخرًا', 'الفترة الأخيرة'])) clarifications.push(clarification('period'));
  if (has(s, ['my scope', 'my permitted scope', 'نطاقي', 'صلاحياتي'])) { def.scope = {}; changes.push('scope:my_permitted_scope'); assumptions.push('Scope remains the caller permitted scope.'); }
  else if (has(s, ['all regions', 'everywhere', 'كل المناطق', 'جميع المناطق'])) clarifications.push(clarification('scope'));
  const region = s.match(/(?:region|منطقة)\s*(?:id\s*)?(\d{1,2})/);
  if (region) { def.scope = { ...def.scope, region_id: Number(region[1]) }; changes.push(`scope:region_${region[1]}`); }
  for (const [group, words] of GROUP_WORDS) if (group && has(s, words)) { def.group_by = group; changes.push(`group_by:${group}`); }
  if (has(s, ['no grouping', 'ungroup', 'دون تجميع', 'بلا تجميع'])) { delete def.group_by; changes.push('group_by:none'); }
  const wantsColumn = has(s, ['add column', 'show column', 'include column', 'أضف عمود', 'اعرض عمود', 'إضافة عمود']);
  const removeColumn = has(s, ['remove column', 'hide column', 'احذف عمود', 'أخف عمود', 'إزالة عمود']);
  let columnTouched = false;
  for (const [code, words] of Object.entries(COLUMN_WORDS)) {
    if (!has(s, words)) continue;
    if (wantsColumn && !def.columns.includes(code)) { def.columns.push(code); changes.push(`column:add:${code}`); columnTouched = true; }
    if (removeColumn && def.columns.includes(code)) { def.columns = def.columns.filter((c) => c !== code); changes.push(`column:remove:${code}`); columnTouched = true; }
  }
  if ((wantsColumn || removeColumn) && !columnTouched) clarifications.push(clarification('column'));
  const filter = s.match(/(?:filter|where|فلتر|حيث)\s+([a-z][a-z0-9_]{0,59})\s*(=|!=|>=|<=|contains|يحتوي)\s*([^\s,;]+)/i);
  if (filter) {
    const op = filter[2] === '=' ? 'eq' : filter[2] === '!=' ? 'neq' : filter[2] === '>=' ? 'gte' : filter[2] === '<=' ? 'lte' : 'contains';
    def.filters = [...def.filters.filter((f) => f.column !== filter[1]), { column: filter[1]!, op, value: filter[3]! }];
    changes.push(`filter:${filter[1]}`);
  }
  if (has(s, ['clear filters', 'remove filters', 'امسح الفلاتر', 'احذف الفلاتر'])) { def.filters = []; changes.push('filters:clear'); }
  if (has(s, ['count only', 'record count', 'عدد السجلات فقط', 'العدد فقط'])) {
    def.aggregations = [{ column: 'count', fn: 'count' }]; changes.push('aggregation:count');
  } else if (has(s, ['sum ', 'total of', 'مجموع', 'اجمع']) || s === 'sum') {
    const code = Object.keys(COLUMN_WORDS).find((c) => has(s, COLUMN_WORDS[c]!));
    if (code) { def.aggregations = [{ column: code, fn: 'sum' }]; changes.push(`aggregation:sum:${code}`); }
    else clarifications.push(clarification('metric'));
  } else if (has(s, ['average', 'avg', 'متوسط'])) {
    const code = Object.keys(COLUMN_WORDS).find((c) => has(s, COLUMN_WORDS[c]!));
    if (code) { def.aggregations = [{ column: code, fn: 'avg' }]; changes.push(`aggregation:avg:${code}`); }
    else clarifications.push(clarification('metric'));
  }
  if (has(s, ['minimum', 'min of', 'الأدنى', 'أصغر قيمة']) || has(s, ['maximum', 'max of', 'الأعلى قيمة', 'أكبر قيمة'])) {
    const fn = has(s, ['minimum', 'min of', 'الأدنى', 'أصغر قيمة']) ? 'min' : 'max';
    const code = Object.keys(COLUMN_WORDS).find((c) => has(s, COLUMN_WORDS[c]!));
    if (code) { def.aggregations = [{ column: code, fn }]; changes.push(`aggregation:${fn}:${code}`); }
    else clarifications.push(clarification('metric'));
  }
  const move = s.match(/(?:move|reorder|انقل|رتب عمود)\s+(?:column\s+)?([a-z][a-z0-9_]{0,59})\s+(?:first|to front|أولًا|اولا|في المقدمة)/i);
  if (move && def.columns.includes(move[1]!)) {
    def.columns = [move[1]!, ...def.columns.filter((c) => c !== move[1])];
    changes.push(`column:move_first:${move[1]}`);
  } else if (move) clarifications.push(clarification('column'));
  if (has(s, ['grouped view', 'عرض مجمع', 'كمجموعات'])) { def.format.view = 'grouped'; changes.push('format:grouped'); }
  const formula = s.match(/(?:formula|calculated|صيغة|محسوب)\s+([a-z][a-z0-9_]{0,59})\s*(pct|percent|%|difference|ratio|نسبة|فرق)\s+([a-z][a-z0-9_]{0,59})/i);
  if (formula) {
    const opWord = formula[2]!.toLowerCase();
    const op = ['pct', 'percent', '%', 'نسبة'].includes(opWord) ? 'pct' : ['difference', 'فرق'].includes(opWord) ? 'sub' : 'div';
    const code = `calc_${formula[1]}_${formula[3]}`.slice(0, 64);
    def.calculated_fields = [...(def.calculated_fields ?? []).filter((f) => f.code !== code), {
      code, label_en: `${formula[1]} ${op} ${formula[3]}`, label_ar: `${formula[1]} ${op} ${formula[3]}`,
      op, left: { kind: 'column', code: formula[1]! }, right: { kind: 'column', code: formula[3]! }, decimals: def.format.decimals }];
    if (!def.columns.includes(code)) def.columns.push(code);
    changes.push(`formula:${code}`);
  } else if (has(s, ['add formula', 'calculated field', 'أضف صيغة', 'حقل محسوب'])) clarifications.push(clarification('formula'));
  const sort = s.match(/(?:sort by|order by|رتب حسب|ترتيب حسب)\s+([a-z][a-z0-9_]{0,59})(?:\s+(asc|desc|ascending|descending|تصاعدي|تنازلي))?/i);
  if (sort) { def.sort = { column: sort[1]!, dir: has(sort[2] ?? '', ['desc', 'تنازلي']) ? 'desc' : 'asc' }; changes.push(`sort:${sort[1]}`); }
  const top = s.match(/(?:top|limit|أعلى|حد)\s*(\d{1,4})/i);
  if (top) { def.limit = Math.min(5000, Math.max(1, Number(top[1]))); changes.push(`limit:${def.limit}`); }
  if (has(s, ['chart', 'graph', 'رسم', 'مخطط'])) { def.format.view = 'chart'; changes.push('format:chart'); }
  if (has(s, ['table view', 'as table', 'عرض جدول', 'كجدول'])) { def.format.view = 'table'; changes.push('format:table'); }
  if (has(s, ['cards', 'بطاقات'])) { def.format.view = 'cards'; changes.push('format:cards'); }
  if (has(s, ['conditional', 'شرطي', 'ألوان شرطية'])) { def.format.conditional = true; changes.push('format:conditional'); }
  const decimals = s.match(/(?:decimals|decimal places|خانات عشرية|منازل عشرية)\s*(\d)/i);
  if (decimals) { def.format.decimals = Math.min(6, Number(decimals[1])); changes.push(`format:decimals:${def.format.decimals}`); }
  if (has(s, ['currency', 'عملة'])) { def.format.currency = has(s, ['usd', 'dollar', 'دولار']) ? 'USD' : 'LYD'; changes.push(`format:currency:${def.format.currency}`); }
  if (has(s, ['template', 'قالب'])) { def.kind = 'template'; changes.push('kind:template'); }
  if (has(s, ['live report', 'تقرير حي', 'مباشر'])) { def.kind = 'live'; changes.push('kind:live'); }
  if (has(s, ['snapshot', 'لقطة'])) { def.kind = 'snapshot'; changes.push('kind:snapshot'); }
  if (has(s, ['draft', 'مسودة'])) { def.kind = 'draft'; changes.push('kind:draft'); }
  const title = message.slice(0, 512).match(/(?:title|name it|العنوان|سمه|سمّيه)[\s:：]{0,8}(\S.{0,119})$/i);
  if (title && title[1]!.trim().length <= 120) {
    if (/[\u0600-\u06ff]/.test(title[1]!)) def.title_ar = title[1]!.trim(); else def.title_en = title[1]!.trim();
    changes.push('title');
  }
  if (!changes.length && !clarifications.length) clarifications.push(clarification('report'));
  const parsed = customDefinitionSchema.parse(def);
  return { definition: parsed, changed: changes.length > 0, changes, clarifications, assumptions, data_change_intent: false };
}
