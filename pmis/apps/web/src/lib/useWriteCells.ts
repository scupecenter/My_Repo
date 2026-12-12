import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { RegisterRecord, RegisterRecordPatch } from '@/api/types';
import { useGridMenus } from '@/api/uiFeatures';
import { bulkPatchRegister } from '@/api/registersBulkPatch';
import {
  writeCells,
  type UndoResult,
  type WriteCellsOutcome,
  type WriteCellInput,
} from '@/lib/writeCells';

/**
 * G3-1 + package I — the React hook over the writeCells kernel. Paste/fill
 * go through the ONE server write door: POST /registers/:key/records/
 * bulk-patch (#3998; one transaction, one bulk_action_id, mode partial so
 * one bad cell never refuses the rest, per-cell reasons back). Merge order:
 * #3998 (the door) lands before or with this client. No optimistic value
 * survives a cell the server did not apply: the record
 * cache is set before the PATCH and restored on failure (must-have م-7);
 * the lists are invalidated on settle, so the server stays the truth.
 * The paste/fill UI itself (selection, clipboard handlers) lands in G3-3
 * on top of this hook.
 */
export function useWriteCells(key: string) {
  const qc = useQueryClient();
  const gridMenus = useGridMenus();
  const [lastResult, setLastResult] = useState<{ bulkActionId: string; done: number; skipped: number } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const undoRef = useRef<(() => Promise<UndoResult>) | null>(null);

  const run = useCallback(
    async (
      cells: WriteCellInput[],
      opts?: { confirmed?: boolean; signal?: AbortSignal },
    ): Promise<WriteCellsOutcome> => {
      const outcome = await writeCells(cells, {
        maxCells: gridMenus.paste_max_cells ?? 5000,
        confirmed: opts?.confirmed,
        signal: opts?.signal,
        onProgress: (done, total) => setProgress({ done, total }),
        bulkPatch: async ({ cells, bulkActionId, signal }) => {
          const r = await bulkPatchRegister(key, {
            bulk_action_id: bulkActionId,
            mode: 'partial',
            cells: cells.map((c) => ({ record_id: c.record.id, field: c.fieldCode, value: c.value, version: c.record.version })),
          }, { signal });
          return {
            applied: r.cells.filter((c) => c.status === 'applied').map((c) => ({ recordId: c.record_id, fieldCode: c.field, version: r.versions[c.record_id] ?? 0 })),
            skipped: r.cells.filter((c) => c.status !== 'applied').map((c) => ({
              recordId: c.record_id, fieldCode: c.field,
              reason: c.reason === 'version_conflict' ? 'version_conflict' as const : 'save_failed' as const,
              detail: c.reason,
            })),
          };
        },
        patch: async ({ record, data, bulkActionId }) => {
          const updated = await api.patch<RegisterRecord>(`/registers/${key}/records/${record.id}`, {
            version: record.version,
            body: { data, bulk_action_id: bulkActionId } as RegisterRecordPatch & { bulk_action_id?: string },
          });
          return { recordId: updated.id, version: updated.version };
        },
        applyOptimistic: (recordId, data) => {
          qc.setQueryData<RegisterRecord>(['register-record', key, recordId], (old) =>
            old ? { ...old, data: { ...old.data, ...data } } : old,
          );
        },
        revertOptimistic: (recordId, before) => {
          qc.setQueryData<RegisterRecord>(['register-record', key, recordId], (old) =>
            old ? { ...old, data: { ...old.data, ...before } } : old,
          );
        },
      });
      if (outcome.status === 'done') {
        setLastResult({ bulkActionId: outcome.result.bulkActionId, done: outcome.result.done, skipped: outcome.result.skipped.length });
        undoRef.current = outcome.result.undo;
        setCanUndo(outcome.result.undo !== null);
        setProgress(null);
        await qc.invalidateQueries({ queryKey: ['register-records', key] });
      }
      return outcome;
    },
    [key, gridMenus.paste_max_cells, qc],
  );

  const undo = useCallback(async (): Promise<UndoResult | null> => {
    const fn = undoRef.current;
    if (!fn) return null;
    undoRef.current = null;
    setCanUndo(false);
    const result = await fn();
    await qc.invalidateQueries({ queryKey: ['register-records', key] });
    return result;
  }, [key, qc]);

  return { run, undo, canUndo, lastResult, progress, maxCells: gridMenus.paste_max_cells ?? 5000 };
}
