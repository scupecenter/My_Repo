import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bulkPatchSchema } from '../src/registers/bulk-patch.schema';

const goodCell = { record_id: '11111111-1111-1111-1111-111111111111', field: 'title', value: 'New title', version: 3 };

describe('C3-1 bulk-patch request contract', () => {
  it('accepts a minimal valid call and defaults to all_or_nothing', () => {
    const r = bulkPatchSchema.parse({ cells: [goodCell] });
    expect(r.mode).toBe('all_or_nothing');
    expect(r.cells).toHaveLength(1);
    expect(r.bulk_action_id).toBeUndefined();
  });
  it('accepts partial mode, a client bulk_action_id and a reason', () => {
    const r = bulkPatchSchema.parse({
      bulk_action_id: '22222222-2222-2222-2222-222222222222',
      mode: 'partial',
      reason: 'Paste from the weekly sheet',
      cells: [goodCell, { ...goodCell, record_id: '33333333-3333-3333-3333-333333333333', field: 'owner', value: null, version: 1 }],
    });
    expect(r.mode).toBe('partial');
    expect(r.cells[1]?.value).toBeNull();
  });
  it('refuses an empty cell list, more than 5000 cells, a bad mode and a missing version', () => {
    expect(() => bulkPatchSchema.parse({ cells: [] })).toThrow();
    expect(() => bulkPatchSchema.parse({ cells: Array.from({ length: 5001 }, () => goodCell) })).toThrow();
    expect(() => bulkPatchSchema.parse({ mode: 'some', cells: [goodCell] })).toThrow();
    expect(() => bulkPatchSchema.parse({ cells: [{ record_id: goodCell.record_id, field: 'title', value: 'x' }] })).toThrow();
    expect(() => bulkPatchSchema.parse({ cells: [{ ...goodCell, record_id: 'not-a-uuid' }] })).toThrow();
    expect(() => bulkPatchSchema.parse({ cells: [{ ...goodCell, version: 0 }] })).toThrow();
  });
  it('refuses unknown top-level fields', () => {
    expect(() => bulkPatchSchema.parse({ cells: [goodCell], create_rows: true })).toThrow();
  });
});

describe('C3-1 bulk-patch migration (10381)', () => {
  it('the db/sql mirror and the Prisma migration are byte-identical', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/10381_register_bulk_patch.sql'), 'utf8');
    expect(readFileSync(join(__dirname, '../prisma/migrations/10381_register_bulk_patch/migration.sql'), 'utf8')).toBe(sql);
  });
  it('creates the bulk-operation header table and the door, with the audit and the ceiling', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/10381_register_bulk_patch.sql'), 'utf8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS register_bulk_operations');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION reg_bulk_patch(p_register text, p_bulk_action_id uuid, p_cells jsonb, p_mode text, p_reason text)');
    expect(sql).toContain('reg_save_record');
    expect(sql).toContain('SAVEPOINT bulk_cell');
    expect(sql).toContain("log_audit_write('register_bulk_patch'");
    expect(sql).toContain('registers.bulk_patch_max_cells');
    expect(sql).toContain('5000');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('register_bulk_patch_failed');
  });
});
