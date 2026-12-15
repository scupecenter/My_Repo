/**
 * AI/Ask group A (2026-12-14): AI-03.17 report-vs-data clarification and
 * AI-04.04 QC quarantine. Pure deterministic rules, OFF by default.
 * An ambiguous "fix the number" never edits data or definition before the
 * clarifying question; a quarantined record never enters an official
 * report until a human decision releases or corrects it.
 */
export const REPORT_QC_DEFAULTS = {
  correction_clarification: { enabled: false },
  qc_quarantine: { enabled: false },
} as const;

export type CorrectionTarget = 'report_definition' | 'source_data' | 'needs_clarification';
const DATA_HINTS = [/source data|actual record|in the database|البيانات المصدر|السجل الفعلي|في قاعدة البيانات/i];
const REPORT_HINTS = [/formula|column|format|display|chart|الصيغة|العمود|التنسيق|العرض|الرسم/i];
const AMBIGUOUS = [/fix (the )?(number|value|figure)|correct (the )?(number|value)|صحّح الرقم|صحح الرقم|عدّل الرقم|عدل الرقم/i];
export function classifyCorrectionRequest(text: string): { target: CorrectionTarget; question_ar: string; question_en: string; may_edit_data: boolean; may_edit_definition: boolean } {
  const q = {
    question_ar: 'هل تقصد تصحيح العرض/الصيغة في التقرير أم تصحيح البيانات المصدر؟',
    question_en: 'Do you mean fixing the report display/formula, or correcting the source data?',
  };
  if (DATA_HINTS.some((re) => re.test(text))) return { target: 'source_data', ...q, may_edit_data: false, may_edit_definition: false };
  if (REPORT_HINTS.some((re) => re.test(text))) return { target: 'report_definition', ...q, may_edit_data: false, may_edit_definition: true };
  if (AMBIGUOUS.some((re) => re.test(text))) return { target: 'needs_clarification', ...q, may_edit_data: false, may_edit_definition: false };
  return { target: 'needs_clarification', ...q, may_edit_data: false, may_edit_definition: false };
}
/** Even an explicit source-data correction only becomes a proposal: execution
 * still requires the diff/approval/audit path, never a direct edit. */
export function correctionRoute(text: string): { route: 'clarify' | 'edit_definition' | 'propose_data_change'; direct_data_edit: false } {
  const c = classifyCorrectionRequest(text);
  return { route: c.target === 'needs_clarification' ? 'clarify' : c.target === 'report_definition' ? 'edit_definition' : 'propose_data_change', direct_data_edit: false };
}

/** AI-04.04 quarantine. */
export type QuarantineState = 'quarantined' | 'released' | 'corrected' | 'rejected';
export interface QuarantineItem {
  record_id: string; reason: string; owner: string; state: QuarantineState;
  quarantined_at: string; sla_hours: number; decided_by?: string; decision_note?: string;
}
export function entersOfficialReport(item: QuarantineItem | null): boolean {
  return item === null || item.state === 'released' || item.state === 'corrected';
}
export function quarantineQueue(items: readonly QuarantineItem[], nowIso: string): { item: QuarantineItem; overdue: boolean; escalate: boolean }[] {
  return items.filter((i) => i.state === 'quarantined').map((item) => {
    const ageH = (Date.parse(nowIso) - Date.parse(item.quarantined_at)) / 3600000;
    return { item, overdue: ageH > item.sla_hours, escalate: ageH > item.sla_hours * 2 };
  }).sort((a, b) => Number(b.overdue) - Number(a.overdue));
}
export function decideQuarantine(item: QuarantineItem, decision: Exclude<QuarantineState, 'quarantined'>, decidedBy: string, note: string): { ok: boolean; reason: string; item: QuarantineItem } {
  if (item.state !== 'quarantined') return { ok: false, reason: 'already_decided', item };
  if (!decidedBy) return { ok: false, reason: 'human_decider_required', item };
  if (!note.trim()) return { ok: false, reason: 'decision_note_required', item };
  return { ok: true, reason: 'ok', item: { ...item, state: decision, decided_by: decidedBy, decision_note: note } };
}
export function officialReportRows<T extends { record_id: string }>(rows: readonly T[], quarantine: readonly QuarantineItem[]): { included: T[]; excluded_ids: string[] } {
  const byId = new Map(quarantine.map((q) => [q.record_id, q]));
  const included: T[] = []; const excluded_ids: string[] = [];
  for (const row of rows) {
    if (entersOfficialReport(byId.get(row.record_id) ?? null)) included.push(row);
    else excluded_ids.push(row.record_id);
  }
  return { included, excluded_ids };
}
