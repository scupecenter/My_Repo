import { z } from "zod";
import { AI_RECORD_KINDS, kindParam, type AiRecordKind, type AiRecordView } from "./ai-reader.service";
import type { AiSource } from "./ai-features.service";
import { unifyAskBundle, type UnifiedAskBundle } from "../common/ask-bundle";
export type { UnifiedAskBundle };

/**
 * Ask result bundle + structured dialogue state (AI-02 / ASK / INT-02, carrier #3810, migration 9734).
 * Pure and deterministic: the model only writes the narrative; the table, the chart counts, the citations and the
 * query plan below are computed here from the records actually read as the caller, so every number in the bundle
 * traces to a citation that can be opened again through the permission-checked reader door.
 */

/** The context envelope a surface may send (QAL-03). The server re-validates every field and re-reads the
 *  selection as the caller; a forged or hidden id never enters the state, the plan or the prompt. */
export const askContextBody = z
  .object({
    surface: z.enum(["record", "register", "task", "document", "company", "warehouse", "dashboard", "report", "connect", "mobile", "global"]).default("global"),
    selection: z.array(z.object({ kind: kindParam, id: z.string().uuid() }).strict()).max(500).default([]),
    filters: z.object({ state: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), status: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), region: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), site_code: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), register_key: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), record_type: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), doc_type: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), doc_type_code: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), company_type: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), item_group: z.union([z.string().max(120), z.number(), z.boolean()]).optional(), q: z.union([z.string().max(120), z.number(), z.boolean()]).optional() }).strict().default({}),
    period: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().optional(),
    language: z.enum(["ar", "en"]).optional(),
    /** PMO39: the one project this question is scoped to (server-enforced membership + record filter). */
    project_id: z.string().uuid().optional(),
    /** Item 131: the one portfolio this question is scoped to (server-enforced membership; audited). */
    portfolio_id: z.string().uuid().optional(),
  })
  .strict();
export type AskContext = z.infer<typeof askContextBody>;

interface AskCitation extends AiSource {
  citation_id: string;
  /** Openable again as the caller: the reader door re-checks rights, row security and masks on every open. */
  open: { api: string; web: string | null };
  as_of: string;
}

export interface AskClarification {
  code: "ambiguous_correction" | "ambiguous_period" | "ambiguous_comparison";
  question_en: string;
  question_ar: string;
  options: { id: string; label_en: string; label_ar: string; effect_en: string; effect_ar: string }[];
}

export interface AskBundle {
  version: 1;
  request_id: string | null;
  execution_status: "answered" | "needs_clarification" | "no_evidence";
  /** Hard server policy: AI/Ask never executes; a human approves and acts (HITL). */
  can_execute: false;
  answer: string;
  table: { columns: string[]; rows: { kind: string; display: string; field: string; value: string | number | boolean | null; citation_id: string }[]; truncated: boolean };
  chart: { type: "bar"; title_en: string; title_ar: string; series: { label: string; value: number; citation_ids: string[] }[] };
  citations: AskCitation[];
  plan: {
    intent: string;
    entities: string[];
    filters: Record<string, unknown>;
    period: { from: string; to: string } | null;
    grain: "record";
    limit: number;
    records_read: number;
    semantic: boolean;
    as_of: string;
  };
  qc_warnings: { code: string; detail_en: string; detail_ar: string }[];
  clarification: AskClarification | null;
  proposed_actions: { kind: "task" | "report" | "decision"; status: "proposed"; endpoint: string; requires_session: true }[];
  state: Record<string, unknown>;
  // Item 20 unified superset (same shape on every door).
  narrative: string | null;
  query_plan: unknown;
  quick_actions: unknown[];
  followups: unknown[];
  preview: unknown;
  context: unknown;
}

const WEB_PATH: Partial<Record<AiRecordKind, (id: string) => string>> = {
  company: (id) => `/companies/${id}`,
};

function citationFor(r: { kind: string; id: string; display: string }, asOf: string): AskCitation {
  const kind = (AI_RECORD_KINDS as readonly string[]).includes(r.kind) ? (r.kind as AiRecordKind) : null;
  return {
    citation_id: `${r.kind}:${r.id}`,
    entity: r.kind,
    id: r.id,
    display: r.display,
    open: { api: `/ai/records/${r.kind}/${r.id}`, web: kind && WEB_PATH[kind] ? WEB_PATH[kind]!(r.id) : null },
    as_of: asOf,
  };
}

/** Deterministic ambiguity gate (AI-02.01 / ASK-03): a vague correction, period or comparison asks first and
 *  never guesses. A supplied clarification_answer (or a period already in the visible state) closes the gate. */
export function clarificationFor(question: string, ctx: AskContext | undefined, answered: string | undefined): AskClarification | null {
  if (answered) return null;
  const q = question.toLowerCase();
  if (/(صحّح|صحح|تصحيح|fix|correct)/.test(q) && /(رقم|قيمة|بيانات|number|value|data)/.test(q)) {
    return {
      code: "ambiguous_correction",
      question_en: "Do you mean correcting the report definition, or the source data itself?",
      question_ar: "هل تقصد تصحيح تعريف التقرير أم البيانات المصدر نفسها؟",
      options: [
        { id: "report_definition", label_en: "Report definition", label_ar: "تعريف التقرير", effect_en: "The answer explains the definition; no data changes.", effect_ar: "تشرح الإجابة التعريف؛ لا تتغير أي بيانات." },
        { id: "source_data", label_en: "Source data", label_ar: "البيانات المصدر", effect_en: "Only a proposal is prepared; any data change still needs its own diff, approval and audit.", effect_ar: "يُجهَّز مقترح فقط؛ أي تعديل بيانات يحتاج Diff وموافقة وتدقيقًا مستقلين." },
      ],
    };
  }
  if (!ctx?.period && /(مؤخرًا|مؤخرا|الفترة الأخيرة|recently|lately)/.test(q)) {
    return {
      code: "ambiguous_period",
      question_en: "Which period should the answer cover?",
      question_ar: "ما الفترة التي تغطيها الإجابة؟",
      options: [
        { id: "last_30_days", label_en: "Last 30 days", label_ar: "آخر 30 يومًا", effect_en: "The period is stored in the visible state and shown in the plan.", effect_ar: "تُحفظ الفترة في الحالة الظاهرة وتظهر في الخطة." },
        { id: "last_90_days", label_en: "Last 90 days", label_ar: "آخر 90 يومًا", effect_en: "The period is stored in the visible state and shown in the plan.", effect_ar: "تُحفظ الفترة في الحالة الظاهرة وتظهر في الخطة." },
        { id: "current_year", label_en: "Current year", label_ar: "السنة الحالية", effect_en: "The period is stored in the visible state and shown in the plan.", effect_ar: "تُحفظ الفترة في الحالة الظاهرة وتظهر في الخطة." },
      ],
    };
  }
  if (!ctx?.period && /(قارن|مقارنة|compare|comparison)/.test(q) && !/(مقابل|ضد|versus|vs\.?|with last|بالشهر الماضي|بالربع الماضي|بالعام الماضي)/.test(q)) {
    return {
      code: "ambiguous_comparison",
      question_en: "Compared with what baseline?",
      question_ar: "المقارنة مقابل أي أساس؟",
      options: [
        { id: "previous_period", label_en: "Previous period", label_ar: "الفترة السابقة", effect_en: "The baseline is recorded in the visible state.", effect_ar: "يُسجَّل الأساس في الحالة الظاهرة." },
        { id: "same_period_last_year", label_en: "Same period last year", label_ar: "الفترة نفسها من العام الماضي", effect_en: "The baseline is recorded in the visible state.", effect_ar: "يُسجَّل الأساس في الحالة الظاهرة." },
      ],
    };
  }
  return null;
}

/** Applies the validated filters and period to records already read as the caller. A record without a matching
 *  field for a filter is excluded; a record with no date field at all is kept and the plan still declares the
 *  period, so nothing is silently dropped on a guess. */
export function applyContext(records: AiRecordView[], ctx: AskContext | undefined): AiRecordView[] {
  if (!ctx) return records;
  const filters = Object.entries(ctx.filters ?? {}).filter(([k]) => k !== "q");
  return records.filter((r) => {
    for (const [k, v] of filters) {
      const f = r.fields.find((x) => x.code === k);
      if (!f || String(f.value ?? "") !== String(v)) return false;
    }
    if (ctx.period) {
      const dateField = r.fields.find((x) => ["updated_at", "uploaded_at", "planned_date", "due_date"].includes(x.code) && typeof x.value === "string");
      if (dateField) {
        const day = String(dateField.value).slice(0, 10);
        if (day < ctx.period.from || day > ctx.period.to) return false;
      }
    }
    return true;
  });
}

export function buildBundle(args: {
  requestId: string | null;
  answer: string;
  records: AiRecordView[];
  context?: AskContext;
  state: Record<string, unknown>;
  limit: number;
  semantic: boolean;
  clarification: AskClarification | null;
  /** Deterministic-engine sources (fallback door): cited even with no model-read records. */
  sources?: { entity: string; id: string; display: string; href?: string }[];
  proposalsEnabled: boolean;
  hasSession: boolean;
  asOf?: string;
}): AskBundle {
  const asOf = args.asOf ?? new Date().toISOString();
  const citations = args.records.map((r) => citationFor(r, asOf));
  // Item 20 fallback: sources the deterministic engine already sourced stay
  // cited in the bundle; an empty records list never empties citations.
  for (const src of args.sources ?? []) {
    if (citations.some((c) => c.entity === src.entity && c.id === src.id)) continue;
    citations.push({
      citation_id: `${src.entity}:${src.id}`, entity: src.entity, id: src.id, display: src.display,
      ...(src.href ? { href: src.href } : {}),
      open: { api: src.href ?? `/ai/records/${src.entity}/${src.id}`, web: src.href ?? null },
      as_of: asOf,
    });
  }
  const rows: AskBundle["table"]["rows"] = [];
  for (const r of args.records) {
    for (const f of r.fields) {
      if (rows.length >= 500) break;
      rows.push({ kind: r.kind, display: r.display, field: f.code, value: f.value, citation_id: `${r.kind}:${r.id}` });
    }
  }
  if (args.records.length === 0) {
    for (const c of citations) {
      if (rows.length >= 500) break;
      rows.push({ kind: c.entity, display: c.display, field: "source", value: c.href ?? c.id, citation_id: c.citation_id });
    }
  }
  const byKind = new Map<string, string[]>();
  for (const c of citations) byKind.set(c.entity, [...(byKind.get(c.entity) ?? []), c.citation_id]);
  const warnings: AskBundle["qc_warnings"] = [];
  if (args.records.length === 0 && citations.length === 0 && !args.clarification) {
    warnings.push({ code: "no_evidence", detail_en: "No permitted records support an answer; nothing was invented.", detail_ar: "لا سجلات مصرح بها تدعم إجابة؛ لم يُختلق شيء." });
  }
  if (args.records.length >= args.limit) {
    warnings.push({ code: "record_cap_reached", detail_en: "The record cap was reached; narrow the filters or the selection.", detail_ar: "بُلغ حد السجلات؛ ضيّق الفلاتر أو التحديد." });
  }
  const core = {
    version: 1 as const,
    request_id: args.requestId,
    execution_status: (args.clarification ? "needs_clarification" : args.records.length === 0 && citations.length === 0 ? "no_evidence" : "answered") as AskBundle["execution_status"],
    can_execute: false as const,
    answer: args.answer,
    table: { columns: ["kind", "display", "field", "value", "citation_id"], rows, truncated: rows.length >= 500 },
    chart: {
      type: "bar",
      title_en: "Records read by kind",
      title_ar: "السجلات المقروءة حسب النوع",
      series: [...byKind.entries()].map(([label, ids]) => ({ label, value: ids.length, citation_ids: ids })),
    },
    citations,
    plan: {
      intent: args.clarification ? "clarify" : "answer_from_permitted_records",
      entities: [...byKind.keys()],
      filters: (args.context?.filters ?? {}) as Record<string, unknown>,
      period: args.context?.period ?? null,
      grain: "record",
      limit: args.limit,
      records_read: args.records.length,
      semantic: args.semantic,
      as_of: asOf,
    },
    qc_warnings: warnings,
    clarification: args.clarification,
    proposed_actions:
      args.proposalsEnabled && args.hasSession && !args.clarification
        ? (["task", "report", "decision"] as const).map((kind) => ({ kind, status: "proposed" as const, endpoint: "/ai/ask/convert", requires_session: true as const }))
        : [],
    state: args.state,
  };
  // Item 20: every bundle passes through the one unifyAskBundle contract;
  // the typed core fields ride on top, can_execute stays hard false there.
  const unified = unifyAskBundle({
    ...core,
    narrative: core.answer || null,
    query_plan: core.plan,
    context: args.context ?? null,
  });
  return {
    ...core,
    version: unified.version,
    execution_status: unified.execution_status,
    can_execute: unified.can_execute,
    narrative: unified.narrative,
    query_plan: unified.query_plan,
    quick_actions: unified.quick_actions,
    followups: unified.followups,
    preview: unified.preview,
    context: unified.context,
  } as AskBundle;
}
export { unifyAskBundle };
