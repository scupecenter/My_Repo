import { describe, expect, it, vi } from 'vitest';
import { writeCells, type BulkWriteTransport, type WriteCellInput, type WriteField, type WriteRecord } from './writeCells';

/** G3-1: the shared write core — guards (م-3, م-7, م-8, P3-2, P3-5), bulk id (م-4), limits + confirm (م-5, م-6), undo (م-5). */
const rec = (over: Partial<WriteRecord> = {}): WriteRecord => ({
  id: 'r1',
  version: 3,
  state: 'entry',
  allowed_actions: ['view', 'edit'],
  data: { name: 'Old', amount: 10, when: '2026-01-01' },
  ...over,
});

const text: WriteField = { code: 'name', field_type: 'text' };
const num: WriteField = { code: 'amount', field_type: 'number' };
const cell = (record: WriteRecord, field: WriteField, t: string): WriteCellInput => ({ record, field, text: t });

describe('guards — a failed cell is skipped, never written', () => {
  it('blocks an approved record as a frozen baseline (P3-2) and other states as workflow state (P3-5)', async () => {
    const patch = vi.fn(async () => ({ recordId: 'x', version: 4 }));
    const out = await writeCells(
      [
        cell(rec({ state: 'approved' }), text, 'New'),
        cell(rec({ id: 'r2', state: 'in_review' }), text, 'New'),
        cell(rec({ id: 'r3', state: 'voided' }), text, 'New'),
      ],
      { maxCells: 5000, patch },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(0);
    expect(out.result.skipped.map((s) => `${s.recordId}:${s.reason}`)).toEqual([
      'r1:frozen_baseline',
      'r2:workflow_state',
      'r3:workflow_state',
    ]);
    expect(patch).not.toHaveBeenCalled();
  });

  it('skips no-edit, locked-column and computed cells, and unparsable text with its reason', async () => {
    const patch = vi.fn(async () => ({ recordId: 'r1', version: 4 }));
    const out = await writeCells(
      [
        cell(rec({ allowed_actions: ['view'] }), text, 'New'),
        cell(rec(), { ...text, locked: true }, 'New'),
        cell(rec(), { ...num, derived: true }, '5'),
        cell(rec(), num, 'not-a-number'),
        cell(rec(), { code: 'when', field_type: 'date' }, '11/12/2026'),
      ],
      { maxCells: 5000, patch },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.skipped.map((s) => s.reason)).toEqual([
      'no_edit_right',
      'column_locked',
      'computed',
      'not_a_number',
      'date_not_iso',
    ]);
    expect(patch).not.toHaveBeenCalled();
  });
});

describe('one PATCH per record, one shared bulk id', () => {
  it('groups a record’s fields into one PATCH and reuses the bulk id across records', async () => {
    const patch = vi.fn(async ({ record }: { record: WriteRecord; data: Record<string, unknown>; bulkActionId: string }) => ({ recordId: record.id, version: record.version + 1 }));
    const out = await writeCells(
      [cell(rec(), text, 'New'), cell(rec(), num, '١٢٫٥'), cell(rec({ id: 'r2', data: {} }), text, 'Two')],
      { maxCells: 5000, patch },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(3);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch.mock.calls[0]?.[0].data).toEqual({ name: 'New', amount: 12.5 });
    expect(patch.mock.calls[0]?.[0].bulkActionId).toBe(patch.mock.calls[1]?.[0].bulkActionId);
    expect(patch.mock.calls[0]?.[0].bulkActionId).toBe(out.result.bulkActionId);
  });

  it('a repeated cell is written once, last value wins', async () => {
    const patch = vi.fn(async (_args: { record: WriteRecord; data: Record<string, unknown>; bulkActionId: string }) => ({ recordId: 'r1', version: 4 }));
    const out = await writeCells([cell(rec(), text, 'First'), cell(rec(), text, 'Second')], { maxCells: 5000, patch });
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(1);
    expect(patch.mock.calls[0]?.[0].data).toEqual({ name: 'Second' });
  });
});

describe('limits and confirmation', () => {
  it('refuses an operation over the size limit without writing anything', async () => {
    const patch = vi.fn(async () => ({ recordId: 'r1', version: 4 }));
    const cells = Array.from({ length: 6 }, (_, i) => cell(rec({ id: `r${i}` }), text, 'x'));
    const out = await writeCells(cells, { maxCells: 5, patch });
    expect(out).toEqual({ status: 'over_limit', maxCells: 5, attempted: 6 });
    expect(patch).not.toHaveBeenCalled();
  });

  it('asks for confirmation above 100 writable cells and writes once confirmed', async () => {
    const patch = vi.fn(async ({ record }: { record: WriteRecord }) => ({ recordId: record.id, version: 4 }));
    const cells = Array.from({ length: 101 }, (_, i) => cell(rec({ id: `r${i}` }), text, 'x'));
    const asked = await writeCells(cells, { maxCells: 5000, patch });
    expect(asked.status).toBe('needs_confirm');
    if (asked.status !== 'needs_confirm') return;
    expect(asked.affected).toBe(101);
    expect(patch).not.toHaveBeenCalled();
    const done = await writeCells(cells, { maxCells: 5000, confirmed: true, patch });
    expect(done.status).toBe('done');
    expect(patch).toHaveBeenCalledTimes(101);
  });
});

describe('version conflicts and undo', () => {
  it('a version conflict skips only that record, rolls its optimistic value back, and writes the rest', async () => {
    const reverted: Array<{ id: string; before: Record<string, unknown> }> = [];
    const patch = vi.fn(async ({ record }: { record: WriteRecord }) => {
      if (record.id === 'r2') throw Object.assign(new Error('version mismatch'), { status: 409 });
      return { recordId: record.id, version: record.version + 1 };
    });
    const out = await writeCells(
      [cell(rec(), text, 'New'), cell(rec({ id: 'r2', data: {} }), text, 'Two')],
      {
        maxCells: 5000,
        patch,
        revertOptimistic: (id, before) => reverted.push({ id, before }),
      },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(1);
    expect(out.result.skipped).toEqual([{ recordId: 'r2', fieldCode: 'name', reason: 'version_conflict', detail: 'version mismatch' }]);
    expect(reverted).toEqual([{ id: 'r2', before: { name: null } }]);
  });

  it('undo restores the before-values by record id under a new bulk id', async () => {
    const calls: Array<{ id: string; data: Record<string, unknown>; bulk: string }> = [];
    const patch = vi.fn(async ({ record, data, bulkActionId }: { record: WriteRecord; data: Record<string, unknown>; bulkActionId: string }) => {
      calls.push({ id: record.id, data, bulk: bulkActionId });
      return { recordId: record.id, version: record.version + 1 };
    });
    const out = await writeCells([cell(rec(), text, 'New'), cell(rec(), num, '20')], { maxCells: 5000, patch });
    expect(out.status).toBe('done');
    if (out.status !== 'done' || !out.result.undo) return;
    const undo = await out.result.undo();
    expect(undo.done).toBe(2);
    expect(undo.skipped).toEqual([]);
    expect(undo.bulkActionId).not.toBe(out.result.bulkActionId);
    expect(calls[1]).toEqual({ id: 'r1', data: { name: 'Old', amount: 10 }, bulk: undo.bulkActionId });
  });

  it('a cancel stops between records and reports the rest as cancelled', async () => {
    const ctl = new AbortController();
    const patch = vi.fn(async ({ record }: { record: WriteRecord }) => {
      if (record.id === 'r1') ctl.abort();
      return { recordId: record.id, version: 4 };
    });
    const out = await writeCells(
      [cell(rec(), text, 'A'), cell(rec({ id: 'r2', data: {} }), text, 'B')],
      { maxCells: 5000, patch, signal: ctl.signal },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(1);
    expect(out.result.skipped).toEqual([{ recordId: 'r2', fieldCode: 'name', reason: 'cancelled' }]);
  });
});

describe('one bulk write door (package I, #3998 contract)', () => {
  it('sends every writable cell in ONE bulk call, never the per-record PATCH, and maps per-cell results', async () => {
    const patch = vi.fn(async () => ({ recordId: 'x', version: 4 }));
    const bulkPatch = vi.fn<BulkWriteTransport>(async ({ cells }) => ({
      applied: cells.filter((c) => c.fieldCode === 'name').map((c) => ({ recordId: c.record.id, fieldCode: c.fieldCode, version: 4 })),
      skipped: cells.filter((c) => c.fieldCode !== 'name').map((c) => ({ recordId: c.record.id, fieldCode: c.fieldCode, reason: 'version_conflict' as const })),
    }));
    const reverted: Array<[string, Record<string, unknown>]> = [];
    const out = await writeCells(
      [cell(rec(), text, 'New'), cell(rec(), num, '12'), cell(rec({ id: 'r2', data: {} }), text, 'Two')],
      { maxCells: 5000, patch, bulkPatch, revertOptimistic: (id, before) => reverted.push([id, before]) },
    );
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(bulkPatch).toHaveBeenCalledTimes(1);
    expect(bulkPatch.mock.calls[0]?.[0].cells).toHaveLength(3);
    expect(bulkPatch.mock.calls[0]?.[0].bulkActionId).toBe(out.result.bulkActionId);
    expect(patch).not.toHaveBeenCalled();
    expect(out.result.done).toBe(2);
    expect(out.result.skipped).toEqual([{ recordId: 'r1', fieldCode: 'amount', reason: 'version_conflict' }]);
    expect(reverted).toEqual([['r1', { amount: 10 }]]);
    // undo is one inverse bulk call at the applied version, applied cells only
    const undo = await out.result.undo!();
    expect(bulkPatch).toHaveBeenCalledTimes(2);
    expect(bulkPatch.mock.calls[1]?.[0].cells.map((c) => c.fieldCode)).toEqual(['name', 'name']);
    expect(undo.done).toBe(2);
  });

  it('a failed bulk call reverts every optimistic cell and skips every cell once', async () => {
    const patch = vi.fn(async () => ({ recordId: 'x', version: 4 }));
    const bulkPatch = vi.fn<BulkWriteTransport>(async () => { throw new Error('down'); });
    const reverted: string[] = [];
    const out = await writeCells([cell(rec(), text, 'New')], {
      maxCells: 5000, patch, bulkPatch, revertOptimistic: (id) => reverted.push(id),
    });
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.result.done).toBe(0);
    expect(out.result.skipped).toEqual([{ recordId: 'r1', fieldCode: 'name', reason: 'save_failed', detail: 'down' }]);
    expect(reverted).toEqual(['r1']);
    expect(out.result.undo).toBeNull();
  });
});
