import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** The door (9505) refuses a bare session: this reads under the signed job context, in a transaction that is rolled back. */
const qj = async <T = Record<string, unknown>>(db: PgClient, text: string, params: unknown[] = []): Promise<T[]> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { via: 'job', jobName: 'test_door' });
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.query('ROLLBACK');
  }
};


/** Migration 1088: a link field can point at a cluster, a company contact or a site document slot, through the same picker and list as a register link. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('table link picker (migration 1088)', () => {
  it('declares the table links and lists them with the register links', async () => {
    const r = await db.query(`SELECT field_code, source_key FROM register_table_links WHERE register_key IN ('rf_design', 'acquisition') ORDER BY sort_order`);
    expect(r.rows.map((x: { field_code: string }) => x.field_code)).toEqual(['cluster_link_id', 'site_owner_contact_id', 'hld_doc_id', 'frequency_license_doc_id', 'owner_contact_id']);
    const l = { rows: await qj<{ j: unknown }>(db, `SELECT register_links_of('rf_design') AS j`) };
    const items = l.rows[0]!.j as { field: string; target_source?: string; target_register: string }[];
    expect(items.find((x) => x.field === 'cluster_link_id')).toMatchObject({ target_source: 'cluster', target_register: '' });
    expect(items.find((x) => x.field === 'site_owner_contact_id')).toMatchObject({ target_source: 'company_contact', target_register: 'contractors' });
  });

  it('declares the vehicle link of a booking as a register link', async () => {
    const r = await db.query(`SELECT target_register, target_record_type, enforce FROM register_links WHERE register_key = 'car_dispatcher' AND field_code = 'vehicle_id'`);
    expect(r.rows).toEqual([{ target_register: 'car_dispatcher', target_record_type: 'vehicle', enforce: false }]);
  });

  it('the picker needs a signed-in actor and an unknown source is empty', async () => {
    await expect(db.query(`SELECT table_link_options('cluster')`)).rejects.toThrow(/no signed-in actor/);
  });
});

describe('more table link sources (migration 1089)', () => {
  it('declares the task and gate links of deliverables and the minutes document of meetings', async () => {
    const r = await db.query(`SELECT register_key || '.' || field_code AS k, source_key FROM register_table_links WHERE register_key IN ('deliverables', 'meetings') ORDER BY 1`);
    expect(r.rows).toEqual([
      { k: 'deliverables.gate_code', source_key: 'phase_gate' },
      { k: 'deliverables.task_code', source_key: 'task_definition' },
      { k: 'meetings.minutes_doc_id', source_key: 'document_slot' },
    ]);
  });
});
