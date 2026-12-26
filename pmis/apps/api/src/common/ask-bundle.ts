/**
 * Item 20: THE one Ask result bundle. Every bundle-returning door (POST /ask,
 * POST /ai/ask) returns this exact shape from the one engine; Connect Ask
 * writes the same engine's answer into its thread (text + citations);
 * door-specific legacy fields ride alongside, never instead. can_execute is
 * hard false in type and value: Ask/AI propose, a human approves and acts.
 */
export interface UnifiedAskBundle {
  version: 1;
  request_id: string | null;
  execution_status: 'answered' | 'needs_clarification' | 'no_evidence';
  can_execute: false;
  answer: string;
  narrative: string | null;
  table: unknown;
  chart: unknown;
  citations: unknown[];
  plan: unknown;
  query_plan: unknown;
  qc_warnings: { code: string; detail_en: string; detail_ar: string }[];
  clarification: unknown;
  proposed_actions: unknown[];
  quick_actions: unknown[];
  followups: unknown[];
  preview: unknown;
  context: unknown;
  state: unknown;
}

export function unifyAskBundle(p: Partial<UnifiedAskBundle> & { answer?: string; narrative?: string | null }): UnifiedAskBundle {
  const answer = p.answer ?? p.narrative ?? '';
  return {
    version: 1,
    request_id: p.request_id ?? null,
    execution_status: p.execution_status ?? (p.clarification ? 'needs_clarification' : 'answered'),
    can_execute: false,
    answer,
    narrative: p.narrative ?? (answer || null),
    table: p.table ?? null,
    chart: p.chart ?? null,
    citations: p.citations ?? [],
    plan: p.plan ?? p.query_plan ?? null,
    query_plan: p.query_plan ?? p.plan ?? null,
    qc_warnings: p.qc_warnings ?? [],
    clarification: p.clarification ?? null,
    proposed_actions: p.proposed_actions ?? [],
    quick_actions: p.quick_actions ?? [],
    followups: p.followups ?? [],
    preview: p.preview ?? { kind: 'answer', requires_confirmation: false },
    context: p.context ?? null,
    state: p.state ?? null,
  };
}
