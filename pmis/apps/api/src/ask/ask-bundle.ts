/**
 * Ask complete experience (9939): the ONE result bundle every surface renders
 * (web page, anchored header panel, command palette, Connect thread, mobile
 * bottom sheet, voice). Pure builders only: narrative, table, chart, query /
 * operation plan, preview, clarification, follow-ups and quick actions are
 * shaped here from the deterministic engine output or the cited AI answer;
 * no number is computed in this file and no permission is decided here
 * (AskService executes as the caller and the doors enforce scope).
 */

export interface AskContext {
  surface?: string;
  screen?: string;
  entity?: { kind: string; id: string; label?: string };
  selection?: { kind: string; id: string; label?: string }[];
  filters?: Record<string, string | number | boolean | null>;
  period?: string;
  locale?: string;
  /** PMO39: the one project this question is scoped to (server-enforced membership + record filter). */
  project_id?: string;
  /** Item 131: the one portfolio this question is scoped to (server-enforced membership; audited). */
  portfolio_id?: string;
}

export interface AskTurn { role: 'question' | 'answer'; text: string }

export interface AskState {
  engine: string;
  term?: string | null;
  screen?: string;
  period?: string | null;
  filters?: Record<string, string | number | boolean | null>;
  selection_count: number;
  surface?: string | null;
  project_id?: string | null;
  portfolio_id?: string | null;
}

interface ClarificationOption { key: string; label_en: string; label_ar: string; question: string }
export interface Clarification { needed: boolean; reason?: string; options: ClarificationOption[] }

const FOLLOW_UP = /^(and\s+)?(what about|how about|compare|break ?down|detail|only|filter)|^(وماذا عن|ماذا عن|قارن|فصّل|فصل|فقط|وماذا|طيب)/i;
const VAGUE_COUNT = /\b(how many|count|number of)\b|كم|عدد/i;
const HAS_OBJECT = /site|task|report|kpi|indicator|alert|موقع|مواقع|مهمة|مهام|تقرير|مؤشر|تنبيه/i;

/** A follow-up turn reuses the visible state instead of starting over. */
export function isFollowUp(question: string): boolean {
  return FOLLOW_UP.test(question.trim());
}

/**
 * Clarification instead of guessing (AI-02.01/ASK-03): a bare count with no
 * object, a follow-up with no prior state, or a report request with no term
 * and no context each ask one question with tappable options. A question the
 * deterministic resolver already understood never clarifies.
 */
export function clarificationFor(
  question: string,
  engine: string,
  state: AskState | null,
  context: AskContext | null,
): Clarification {
  const q = question.trim();
  if (isFollowUp(q) && !state && !(context?.entity || context?.selection?.length)) {
    return {
      needed: true,
      reason: 'follow_up_without_context',
      options: [
        { key: 'kpi', label_en: 'Current indicators', label_ar: 'المؤشرات الحالية', question: 'progress this week' },
        { key: 'digest', label_en: 'What happened this week', label_ar: 'ماذا حدث هذا الأسبوع', question: 'what happened this week' },
        { key: 'count', label_en: 'How many sites', label_ar: 'كم عدد المواقع', question: 'how many sites' },
      ],
    };
  }
  if (engine === 'none' && VAGUE_COUNT.test(q) && !HAS_OBJECT.test(q)) {
    return {
      needed: true,
      reason: 'count_without_object',
      options: [
        { key: 'sites', label_en: 'Sites', label_ar: 'المواقع', question: 'how many sites' },
        { key: 'sites_progress', label_en: 'Sites in progress', label_ar: 'المواقع قيد التنفيذ', question: 'how many sites in progress' },
        { key: 'kpi', label_en: 'Indicators', label_ar: 'المؤشرات', question: 'progress this week' },
      ],
    };
  }
  if (engine === 'report' && !context?.entity && q.replace(/report|reports|تقرير|تقارير/gi, '').trim().length < 3) {
    return {
      needed: true,
      reason: 'report_without_term',
      options: [
        { key: 'templates', label_en: 'Open report templates', label_ar: 'فتح قوالب التقارير', question: 'report templates' },
        { key: 'digest', label_en: 'Weekly digest', label_ar: 'ملخص الأسبوع', question: 'what happened this week' },
      ],
    };
  }
  return { needed: false, options: [] };
}

export interface BundleTable { columns: string[]; rows: (string | number | null)[][] }
export interface BundleChart { kind: 'bar'; series: { label: string; value: number }[] }

type Json = Record<string, unknown>;

/** Table + chart shaped from engine output already computed as the caller. */
export function tableAndChart(engine: string, out: Json): { table: BundleTable | null; chart: BundleChart | null } {
  if (engine === 'kpi' && Array.isArray(out.kpis)) {
    const rows = (out.kpis as Json[]).map((k) => [String(k.code ?? ''), (k.value as number | null) ?? null, String(k.unit ?? '')]);
    const series = (out.kpis as Json[])
      .filter((k) => typeof k.value === 'number')
      .map((k) => ({ label: String(k.code ?? ''), value: k.value as number }));
    return { table: { columns: ['indicator', 'value', 'unit'], rows }, chart: series.length ? { kind: 'bar', series } : null };
  }
  if (engine === 'count' && out.count && typeof out.count === 'object') {
    const c = out.count as Json;
    const sample = Array.isArray(c.sample) ? (c.sample as Json[]) : [];
    return {
      table: { columns: ['site', 'href'], rows: sample.map((s) => [String(s.title ?? ''), String(s.href ?? '')]) },
      chart: typeof c.total === 'number' ? { kind: 'bar', series: [{ label: 'sites', value: c.total }] } : null,
    };
  }
  if ((engine === 'digest' || engine === 'check') && Array.isArray(out.checks)) {
    const digest = (out.digest ?? null) as Json | null;
    const items = digest && Array.isArray(digest.items) ? (digest.items as Json[]) : [];
    const rows: (string | number | null)[][] = items.map((i) => [String(i.title ?? ''), Number(i.fires ?? 0)]);
    for (const c of out.checks as Json[]) rows.push([String(c.name_en ?? c.name_ar ?? c.kind ?? 'check'), null]);
    const series = items.filter((i) => typeof i.fires === 'number').map((i) => ({ label: String(i.title ?? ''), value: i.fires as number }));
    return { table: rows.length ? { columns: ['item', 'count'], rows } : null, chart: series.length ? { kind: 'bar', series } : null };
  }
  if (engine === 'search' && Array.isArray(out.groups)) {
    const rows: (string | number | null)[][] = [];
    const series: { label: string; value: number }[] = [];
    for (const g of out.groups as Json[]) {
      series.push({ label: String(g.type ?? ''), value: Number(g.total ?? 0) });
      for (const it of (Array.isArray(g.items) ? (g.items as Json[]) : [])) {
        rows.push([String(g.type ?? ''), String(it.title ?? ''), String(it.href ?? '')]);
      }
    }
    return { table: rows.length ? { columns: ['group', 'title', 'href'], rows } : null, chart: series.length ? { kind: 'bar', series } : null };
  }
  if (engine === 'view' && Array.isArray(out.views)) {
    return { table: { columns: ['view', 'screen'], rows: (out.views as Json[]).map((v) => [String(v.name ?? ''), String(v.screen_key ?? '')]) }, chart: null };
  }
  return { table: null, chart: null };
}

export interface QueryPlan {
  engine: string;
  understood: string;
  filters: Record<string, string | number | boolean | null>;
  selection_count: number;
  surface: string | null;
  screen: string | null;
  period: string | null;
  requires_confirmation: boolean;
  steps: string[];
}

/** The visible query/operation plan (AI-02.03): what will run, on what scope. */
export function queryPlan(
  engine: string,
  question: string,
  context: AskContext | null,
  pending: boolean,
): QueryPlan {
  return {
    engine,
    understood: question.trim().slice(0, 300),
    filters: context?.filters ?? {},
    selection_count: context?.selection?.length ?? 0,
    surface: context?.surface ?? null,
    screen: context?.screen ?? null,
    period: context?.period ?? null,
    requires_confirmation: pending,
    steps: pending
      ? ['understand', 'preview_query', 'await_confirmation', 'execute_as_caller', 'cite_sources']
      : ['understand', 'execute_as_caller', 'cite_sources'],
  };
}

export interface QuickAction { key: string; label_en: string; label_ar: string; kind: 'follow_up' | 'extension' | 'navigate'; question?: string; action?: string; href?: string }

/** Contextual quick actions; extension actions appear only while enabled. */
export function quickActions(
  engine: string,
  extensions: Record<string, { enabled?: boolean } | undefined>,
  lang: 'ar' | 'en',
): QuickAction[] {
  const out: QuickAction[] = [
    { key: 'compare_period', label_en: 'Compare with last period', label_ar: 'قارن بالفترة الماضية', kind: 'follow_up', question: lang === 'ar' ? 'وماذا عن الفترة الماضية؟' : 'what about last period?' },
    { key: 'break_down', label_en: 'Break it down', label_ar: 'فصّل النتيجة', kind: 'follow_up', question: lang === 'ar' ? 'فصّل حسب الحالة' : 'break down by status' },
    { key: 'digest', label_en: 'What happened this week', label_ar: 'ماذا حدث هذا الأسبوع', kind: 'follow_up', question: 'what happened this week' },
  ];
  if (extensions.report_from_chat?.enabled) out.push({ key: 'report_from_chat', label_en: 'Turn into a report', label_ar: 'حوّل إلى تقرير', kind: 'extension', action: 'report_from_chat' });
  if (extensions.convert?.enabled) {
    out.push({ key: 'convert_task', label_en: 'Propose a task', label_ar: 'اقترح مهمة', kind: 'extension', action: 'convert' });
    out.push({ key: 'convert_decision', label_en: 'Propose a decision', label_ar: 'اقترح قرارًا', kind: 'extension', action: 'convert_decision' });
  }
  if (extensions.save_share?.enabled) out.push({ key: 'save_share', label_en: 'Save / share conversation', label_ar: 'حفظ / مشاركة المحادثة', kind: 'extension', action: 'save_share' });
  if (extensions.writing?.enabled) out.push({ key: 'writing', label_en: 'Write / summarize / translate', label_ar: 'كتابة / تلخيص / ترجمة', kind: 'extension', action: 'writing' });
  if (engine === 'count') out.push({ key: 'open_sites', label_en: 'Open the Site Register', label_ar: 'فتح سجل المواقع', kind: 'navigate', href: '/sites' });
  if (engine === 'kpi') out.push({ key: 'open_dashboard', label_en: 'Open the Dashboard', label_ar: 'فتح لوحة المتابعة', kind: 'navigate', href: '/dashboard' });
  return out;
}

/** The state a surface shows as chips and sends back on the next turn. */
export function stateOf(
  engine: string,
  context: AskContext | null,
  term?: string | null,
): AskState {
  return {
    engine,
    term: term ?? null,
    screen: context?.screen,
    period: context?.period ?? null,
    filters: context?.filters ?? {},
    selection_count: context?.selection?.length ?? 0,
    surface: context?.surface ?? null,
    project_id: context?.project_id ?? null,
    portfolio_id: context?.portfolio_id ?? null,
  };
}

// Item 20: one canonical bundle shape for every door.
export { unifyAskBundle, type UnifiedAskBundle } from '../common/ask-bundle';
