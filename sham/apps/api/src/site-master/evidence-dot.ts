/** The evidence dot of a task-backed cell, in its own module: registers.service needs the pure function and site-master.service needs the registers-backed lists, so importing it from the service closed a registers -> site-master -> sites -> registers cycle. The service re-exports it for existing importers. */

/** The evidence dot beside a date: `need` mandatory slots, `approved` of them approved, `pending` uploaded or in review. */
export interface EvidenceDot { state: 'green' | 'yellow' | 'red'; need: number; approved: number; pending: number; missing: number; rejected: number; expired: number }

/**
 * The colour of the evidence dot of a task-backed cell (owner decision 2026-11-26). No mandatory document: no dot. RED: a document still has to be uploaded
 * (missing, rejected or expired). YELLOW: all are uploaded but some wait for review or approval. GREEN: all are approved.
 */
export function evidenceDot(c: { need: number; missing: number; rejected: number; expired: number; pending: number }): EvidenceDot | undefined {
  if (c.need <= 0) return undefined;
  const approved = Math.max(0, c.need - c.missing - c.rejected - c.pending);
  const state = c.missing > 0 || c.rejected > 0 || c.expired > 0 ? 'red' : c.pending > 0 ? 'yellow' : 'green';
  return { state, need: c.need, approved, pending: c.pending, missing: c.missing, rejected: c.rejected, expired: c.expired };
}
