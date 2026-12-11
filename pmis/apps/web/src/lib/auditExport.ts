import type { AuditRow } from '@/api/logs';

/** The PMO setting audit keys: the PMO pages audit under pmo.* (P2-4). The general export stays deferred (ر-5, S2-7). */
export const PMO_AUDIT_KEY_PREFIX = 'pmo.';

/** The PMO settings changes among the audit rows: setting rows whose key starts with pmo. */
export function pmoAuditRows(rows: readonly AuditRow[]): AuditRow[] {
  return rows.filter((r) => r.entity_type === 'setting' && (r.entity_id ?? '').startsWith(PMO_AUDIT_KEY_PREFIX));
}

/** One audit row as a flat JSON object for the export (the evidence pack reads id, at, actor, action, key, before, after, reason). */
export function auditRowToJson(r: AuditRow): Record<string, unknown> {
  return {
    id: r.id, at: r.at,
    actor: r.actor ? { id: r.actor.id, display_name: r.actor.display_name, employee_id: r.actor.employee_id ?? null } : null,
    action: r.action, entity_type: r.entity_type, entity_id: r.entity_id ?? null,
    before: r.before ?? null, after: r.after ?? null, reason: r.reason ?? null,
  };
}

/** The PMO settings changes as JSON (an array of flat rows). */
export function auditRowsToJson(rows: readonly AuditRow[]): string {
  return JSON.stringify(rows.map(auditRowToJson), null, 2);
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The PMO settings changes as CSV (one row per change; before/after as JSON). */
export function auditRowsToCsv(rows: readonly AuditRow[]): string {
  const head = ['at', 'actor', 'action', 'entity_id', 'before', 'after', 'reason'];
  const lines = rows.map((r) => [
    r.at, r.actor?.display_name ?? '', r.action, r.entity_id ?? '',
    r.before ?? null, r.after ?? null, r.reason ?? '',
  ].map(csvCell).join(','));
  return [head.join(','), ...lines].join('\n');
}

/** Downloads a text file in the browser (a no-op where there is no document). */
export function downloadTextFile(filename: string, text: string, mime: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
