import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4244 (I-6): formula breadth — strings/dates, cross-register inputs, chaining. Every 0954 tree still validates and computes
 * the same value (the old validator runs for old trees); trees that use a new op, a link node, a computed field or a non-number field go
 * through rcol_check_expr2(). A cycle evaluates to no result, never a loop. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('formula breadth (4244)', () => {
  it('validates old trees the old way, accepts string/date/link/chained trees, and computes them on save', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const fails = async (run: () => Promise<unknown>) => {
        await db.query('SAVEPOINT s');
        await expect(run()).rejects.toThrow(/./);
        await db.query('ROLLBACK TO s');
      };
      const check = (register: string, expr: unknown) => db.query(`SELECT rcol_check_formula($1::text, $2::jsonb)`, [register, JSON.stringify({ expr })]);
      // old tree: still valid, still the old validator
      await check('contract_boq', { op: 'mul', args: [{ field: 'contract_qty' }, { field: 'unit_price' }] });
      // old tree, bad: a text field in add is still refused
      await fails(() => check('procurement', { op: 'add', args: [{ field: 'pr_no' }, { const: 1 }] }));
      // new trees: strings, dates, chaining, links
      await check('procurement', { op: 'concat', args: [{ op: 'upper', args: [{ field: 'pr_no' }] }, { const: ' / ' }, { field: 'order_status' }] });
      await check('procurement', { op: 'date_add', args: [{ field: 'pr_date' }, { const: 30 }] });
      await check('contract_boq', { op: 'mul', args: [{ field: 'line_total' }, { const: 1.15 }] });
      await check('invoices', { link: { field: 'procurement_record_id', source: 'pr_no' } });
      await fails(() => check('procurement', { op: 'date_add', args: [{ field: 'pr_no' }, { const: 1 }] }));
      await fails(() => check('invoices', { link: { field: 'no_such_link', source: 'pr_no' } }));

      const addField = (register: string, code: string, type: string, expr: unknown) => db.query(
        `INSERT INTO register_fields (register_key, code, label_en, field_type, derived, options, is_active)
         VALUES ($1, $2, $3, $4, true, $5::jsonb, true)`,
        [register, code, code, type, JSON.stringify({ formula: { expr } })]);
      await addField('procurement', 'auto_label', 'text', { op: 'concat', args: [{ op: 'upper', args: [{ field: 'pr_no' }] }, { const: ' / ' }, { field: 'order_status' }] });
      await addField('procurement', 'auto_due', 'date', { op: 'date_add', args: [{ field: 'pr_date' }, { const: 30 }] });
      await addField('contract_boq', 'line_total', 'number', { op: 'mul', args: [{ field: 'contract_qty' }, { field: 'unit_price' }] });
      await addField('contract_boq', 'line_total_vat', 'number', { op: 'mul', args: [{ field: 'line_total' }, { const: 1.15 }] });
      await addField('invoices', 'auto_pr', 'text', { link: { field: 'procurement_record_id', source: 'pr_no' } });

      const site = await makeSite(db, REGION, { prefix: 'FRM' });
      const ins = (key: string, data: Record<string, unknown>, state = 'entry') => db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id, data`,
        [key, site.id, REGION, state, adminId, JSON.stringify(data)]);
      const proc = (await ins('procurement', { scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-F1', pr_date: '2026-01-05', order_status: 'Open' }, 'approved')).rows[0];
      expect(proc.data.auto_label).toBe('PR-F1 / OPEN');
      expect(proc.data.auto_due).toBe('2026-02-04');
      const boq = (await ins('contract_boq', { code: 'BOQ-1', contract_qty: 10, unit_price: 5 })).rows[0];
      expect(Number(boq.data.line_total)).toBe(50);
      expect(Number(boq.data.line_total_vat)).toBe(57.5);
      const inv = (await ins('invoices', { code: 'INV-1', procurement_record_id: proc.entity_id })).rows[0];
      expect(inv.data.auto_pr).toBe('PR-F1');
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
});
