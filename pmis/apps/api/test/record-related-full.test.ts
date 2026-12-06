import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/** G-B16 (records review 2026-12-05, migration 4147): record_related() also lists the table links (register_table_links:
 * a company contact here) and the optical-fiber purchase-request set (hlc_pr_links), both directions. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  site = await makeSite(db, 3, { prefix: 'GB16' });
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const related = async (key: string, entity: string) =>
  (await db.query(`SELECT record_related($1::text, $2::uuid) AS r`, [key, entity])).rows[0].r as {
    direction: string; register_key: string; field: string; items: { entity_id: string; title: string }[];
  }[];

const mkRecord = async (key: string, type: string, data: Record<string, string>, state = 'entry') =>
  (
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 3, false, true, $4, 1, $5::jsonb, '{}'::jsonb, $6, now()) RETURNING id, entity_id`,
      [key, type, site.id, state, JSON.stringify(data), admin.user.id],
    )
  ).rows[0] as { id: string; entity_id: string };

describe('record_related: table links and the HLC PR set (4147)', () => {
  it('lists a company contact named by an acquisition record (table link)', async () => {
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`GB16 party ${Date.now()}`])).rows[0];
    const contact = (await db.query(`INSERT INTO company_contacts (party_id, name) VALUES ($1, $2) RETURNING id`, [party.id, `GB16 Contact ${Date.now()}`])).rows[0];
    const acq = await mkRecord('acquisition', 'candidate', { owner_contact_id: contact.id });
    const groups = await related('acquisition', acq.entity_id);
    const g = groups.find((x) => x.direction === 'to' && x.register_key === 'company_contact' && x.field === 'owner_contact_id');
    expect(g).toBeTruthy();
    expect(g!.items[0].entity_id).toBe(contact.id);
    expect(g!.items[0].title).toContain('GB16 Contact');
  });
  it('lists the optical-fiber PR set on the HLC record and the reverse on the order', async () => {
    const pr = await mkRecord('procurement', 'order', {}, 'approved');
    const hlc = await mkRecord('hlc', 'fiber', {});
    await db.query(`INSERT INTO hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id) VALUES ($1, $2, $3, 3)`, [hlc.id, pr.entity_id, site.id]);
    const fwd = await related('hlc', hlc.entity_id);
    const gf = fwd.find((x) => x.direction === 'to' && x.register_key === 'procurement' && x.field === 'hlc_pr_links');
    expect(gf).toBeTruthy();
    expect(gf!.items.map((i) => i.entity_id)).toContain(pr.entity_id);
    const back = await related('procurement', pr.entity_id);
    const gb = back.find((x) => x.direction === 'from' && x.register_key === 'hlc' && x.field === 'hlc_pr_links');
    expect(gb).toBeTruthy();
    expect(gb!.items.map((i) => i.entity_id)).toContain(hlc.entity_id);
  });
});
