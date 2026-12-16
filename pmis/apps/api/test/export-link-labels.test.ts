import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withLinkLabelColumns, type RegisterSheetColumn } from '../src/exports/master-layout';

/** Links review gap 21 (migration 4331): the export writes the label of a linked record next to the id. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4331_export_link_labels', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4331_export_link_labels.sql'), 'utf8');

const col = (code: string, source: RegisterSheetColumn['source'] = 'field'): RegisterSheetColumn => ({ header: code.toUpperCase(), source, code, personal: false });

describe('export link labels (4331)', () => {
  it('the prisma mirror is byte-identical to db/sql', () => {
    expect(sql).toBe(mirror);
  });

  it('adds exactly the two read-only doors; no table, no column, no key', () => {
    expect(sql).toContain('FUNCTION export_link_defs(p_register text)');
    expect(sql).toContain('FUNCTION export_link_label_map(p_register text, p_field text, p_ids uuid[])');
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/INSERT INTO/i);
  });

  it('labels under the caller own rights, as the Linked records view (0650)', () => {
    expect(sql).toContain('SECURITY INVOKER');
    expect(sql).toContain('app_region_read');
    expect(sql).toContain("wf_actor_regions(d.target_register, 'view')");
    expect(sql).toContain('register_link_label');
    expect(sql).toContain("x.state <> 'voided'");
    expect(sql).toContain('e.id = i.id'); // the `hlc` register links can hold a version row id: resolve the entity, then the current version
  });

  it('withLinkLabelColumns adds a (label) sibling after each link column and keeps the id column', () => {
    const out = withLinkLabelColumns([col('#', 'row_no'), col('order_id'), col('amount')], new Set(['order_id']));
    expect(out.map((c) => [c.source, c.code, c.header])).toEqual([
      ['row_no', '#', '#'],
      ['field', 'order_id', 'ORDER_ID'],
      ['link_label', 'order_id', 'ORDER_ID (label)'],
      ['field', 'amount', 'AMOUNT'],
    ]);
  });

  it('withLinkLabelColumns without links returns the columns unchanged, and never labels a non-field column', () => {
    const cols = [col('site_code', 'site'), col('order_id')];
    expect(withLinkLabelColumns(cols, new Set())).toBe(cols);
    expect(withLinkLabelColumns(cols, new Set(['site_code'])).map((c) => c.source)).toEqual(['site', 'field']);
  });
});
