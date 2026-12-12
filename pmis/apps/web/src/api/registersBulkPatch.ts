import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/**
 * C3-1: the web client for the single server-side bulk-patch endpoint (POST /registers/:key/records/bulk-patch).
 * Paste, fill and cut (C3-2 / C3-3) call this instead of N PATCH requests: one call, one transaction, one
 * bulk_action_id. The progress callback is coarse on purpose — one request has no per-cell progress on the wire —
 * so callers show "sending" while it runs and the result counts when it lands; AbortController cancels the call
 * (the server rolls the transaction back with it). A retry sends only the failed cells, as a new bulk call.
 */
export interface BulkPatchCellInput { record_id: string; field: string; value: unknown; version: number }
export interface BulkPatchInput { bulk_action_id?: string; mode?: 'all_or_nothing' | 'partial'; reason?: string; cells: BulkPatchCellInput[] }
export interface BulkPatchCellResult { index: number; record_id: string; field: string; status: 'applied' | 'skipped' | 'failed'; reason?: string }
export interface BulkPatchResult {
  bulk_action_id: string;
  register_key: string;
  mode: 'all_or_nothing' | 'partial';
  applied: number;
  skipped: number;
  failed: number;
  cells: BulkPatchCellResult[];
  versions: Record<string, number>;
  replayed?: boolean;
}

export type BulkPatchPhase = 'sending' | 'done';
export interface BulkPatchOptions { signal?: AbortSignal; onProgress?: (phase: BulkPatchPhase) => void }

/** One bulk call. The bulk_action_id doubles as the idempotency key: re-sending it replays the stored result. */
export async function bulkPatchRegister(key: string, input: BulkPatchInput, opts: BulkPatchOptions = {}): Promise<BulkPatchResult> {
  const bulkActionId = input.bulk_action_id ?? crypto.randomUUID();
  opts.onProgress?.('sending');
  const r = await api.post<BulkPatchResult>(`/registers/${key}/records/bulk-patch`, {
    body: { ...input, bulk_action_id: bulkActionId },
    idempotencyKey: bulkActionId,
    signal: opts.signal,
  });
  opts.onProgress?.('done');
  return r;
}

/** Splits a large paste into bulk calls of at most `maxCells` cells each (the server ceiling is 5000). */
export function splitBulkCells(cells: BulkPatchCellInput[], maxCells: number): BulkPatchCellInput[][] {
  const max = Math.max(1, Math.floor(maxCells));
  const out: BulkPatchCellInput[][] = [];
  for (let i = 0; i < cells.length; i += max) out.push(cells.slice(i, i + max));
  return out;
}

/** The cells of a previous call to send again: only the failed ones, with their fresh versions where known. */
export function failedCellsForRetry(result: BulkPatchResult, original: BulkPatchCellInput[]): BulkPatchCellInput[] {
  const failed = new Set(result.cells.filter((c) => c.status === 'failed').map((c) => c.index));
  return original.filter((_, i) => failed.has(i)).map((c) => ({ ...c, version: result.versions[c.record_id] ?? c.version }));
}

/** One-line counts for the progress bar and the toast after a bulk call. */
export function bulkPatchSummary(result: BulkPatchResult): { applied: number; skipped: number; failed: number; total: number } {
  return { applied: result.applied, skipped: result.skipped, failed: result.failed, total: result.applied + result.skipped + result.failed };
}

const refresh = (qc: QueryClient, key: string) => {
  void qc.invalidateQueries({ queryKey: ['registers', key, 'records'] });
  void qc.invalidateQueries({ queryKey: ['registers'] });
};

/** React Query mutation for the bulk call; settles by refreshing the register records. */
export function useBulkPatchRegister(key: string) {
  const qc = useQueryClient();
  return useMutation<BulkPatchResult, ApiError, { input: BulkPatchInput; opts?: BulkPatchOptions }>({
    mutationFn: ({ input, opts }) => bulkPatchRegister(key, input, opts),
    onSettled: () => refresh(qc, key),
  });
}
