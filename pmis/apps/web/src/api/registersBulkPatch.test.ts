import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from './client';
import {
  bulkPatchRegister, bulkPatchSummary, failedCellsForRetry, splitBulkCells, useBulkPatchRegister,
  type BulkPatchCellInput, type BulkPatchCellResult, type BulkPatchInput, type BulkPatchOptions,
  type BulkPatchPhase, type BulkPatchResult,
} from './registersBulkPatch';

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

describe('C3-1 bulk-patch client call', () => {
  const bulkId = '11111111-1111-1111-1111-111111111111';
  const answer: BulkPatchResult = {
    bulk_action_id: bulkId, register_key: 'risks', mode: 'partial',
    applied: 1, skipped: 0, failed: 1,
    cells: [
      { index: 0, record_id: cells(2)[0]!.record_id, field: 'title', status: 'applied' },
      { index: 1, record_id: cells(2)[1]!.record_id, field: 'title', status: 'failed', reason: 'locked' },
    ],
    versions: { [cells(2)[0]!.record_id]: 2 },
  };

  it('sends one call with the bulk_action_id as the idempotency key and reports both phases', async () => {
    let seenKey: string | null = null;
    let seenBody: BulkPatchInput | undefined;
    server.use(http.post(`${API_BASE}/registers/risks/records/bulk-patch`, async ({ request }) => {
      seenKey = request.headers.get('Idempotency-Key');
      seenBody = (await request.json()) as BulkPatchInput;
      return HttpResponse.json(answer);
    }));
    const phases: BulkPatchPhase[] = [];
    const opts: BulkPatchOptions = { onProgress: (phase) => phases.push(phase) };
    const input: BulkPatchInput = { bulk_action_id: bulkId, mode: 'partial', cells: cells(2) };
    const result = await bulkPatchRegister('risks', input, opts);
    expect(seenKey).toBe(bulkId);
    expect(seenBody?.bulk_action_id).toBe(bulkId);
    expect(seenBody?.mode).toBe('partial');
    expect(seenBody?.cells).toHaveLength(2);
    expect(phases).toEqual(['sending', 'done']);
    const first: BulkPatchCellResult = result.cells[0]!;
    expect(first.status).toBe('applied');
    expect(result.applied).toBe(1);
  });

  it('the mutation hook settles by refreshing the register records', async () => {
    server.use(http.post(`${API_BASE}/registers/risks/records/bulk-patch`, () => HttpResponse.json(answer)));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(['registers', 'risks', 'records'], { rows: [] });
    qc.setQueryData(['registers'], { rows: [] });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
    const { result } = renderHook(() => useBulkPatchRegister('risks'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ input: { bulk_action_id: bulkId, mode: 'partial', cells: cells(2) } });
    });
    expect(result.current.data?.applied).toBe(1);
    expect(qc.getQueryState(['registers', 'risks', 'records'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['registers'])?.isInvalidated).toBe(true);
  });
});
