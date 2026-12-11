import { describe, expect, it } from 'vitest';
import { bulkPatchSummary, failedCellsForRetry, splitBulkCells, type BulkPatchCellInput, type BulkPatchResult } from './registersBulkPatch';

const cells = (n: number): BulkPatchCellInput[] =>
  Array.from({ length: n }, (_, i) => ({ record_id: `00000000-0000-0000-0000-00000000000${i + 1}`, field: 'title', value: `v${i}`, version: 1 }));

describe('C3-1 bulk-patch client helpers', () => {
  it('splits cells into chunks of at most the ceiling', () => {
    const chunks = splitBulkCells(cells(12), 5);
    expect(chunks.map((c) => c.length)).toEqual([5, 5, 2]);
    expect(splitBulkCells([], 5)).toEqual([]);
    expect(splitBulkCells(cells(3), 5000)).toHaveLength(1);
  });
  it('retries only the failed cells, with fresh versions where the server returned them', () => {
    const original = cells(3);
    const result: BulkPatchResult = {
      bulk_action_id: 'b', register_key: 'risks', mode: 'partial', applied: 2, skipped: 0, failed: 1,
      cells: [
        { index: 0, record_id: original[0]!.record_id, field: 'title', status: 'applied' },
        { index: 1, record_id: original[1]!.record_id, field: 'title', status: 'failed', reason: 'locked' },
        { index: 2, record_id: original[2]!.record_id, field: 'title', status: 'applied' },
      ],
      versions: { [original[1]!.record_id]: 4 },
    };
    const retry = failedCellsForRetry(result, original);
    expect(retry).toHaveLength(1);
    expect(retry[0]?.record_id).toBe(original[1]?.record_id);
    expect(retry[0]?.version).toBe(4);
  });
  it('summarises one bulk result as applied / skipped / failed / total', () => {
    expect(bulkPatchSummary({ bulk_action_id: 'b', register_key: 'r', mode: 'partial', applied: 8, skipped: 1, failed: 1, cells: [], versions: {} }))
      .toEqual({ applied: 8, skipped: 1, failed: 1, total: 10 });
  });
});
