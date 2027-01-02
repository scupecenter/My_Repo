import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { docFlow, type DocFlow } from './doc-helpers';
import { startApp, superDbDocs } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * RG-ASB: the As-Built quantities feed the quantities of the CW PAC form (lib_cw_boq). A site without an As-Built quantity keeps the net DN minus RN; a linked
 * As-Built item with an approved CW record above 0 replaces it and is marked "As-Built"; the setting forms.pac_qty_source = net switches the link off.
 */
const R = 3;
const TAG = `AB${Date.now() % 100000}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let flow: DocFlow;
let itemId: string;
let asbCode: string;
let pacTemplateId: string;

const boq = async (): Promise<{ item_code: string; qty: string; remark: string }[]> =>
  (await db.query(`SELECT lib_cw_boq($1::uuid) AS b`, [flow.site.id])).rows[0].b;
const mine = async () => (await boq()).filter((r) => r.item_code === `IT-${TAG}`);

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = await plainAdmin(app, db);
  flow = await docFlow(app, db, 'A2', { region: R });
  itemId = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name, unit) VALUES ($1, 'CW', $2, 'pcs') RETURNING id`, [`IT-${TAG}`, `Cabinet ${TAG}`])).rows[0].id;
  const move = async (type: 'cw_dn' | 'cw_rn', qty: number) => {
    const ent = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'warehouse', $1, $2, $3, 1, '{}'::jsonb, '{}'::jsonb, $4, now()) RETURNING id, entity_id`,
      [type, flow.site.id, R, admin.user.id])).rows[0];
    const mv = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, created_by, posted_at)
       VALUES ($1, $2, $3, $4, 'posted', $5, $6, $7, now()) RETURNING id`,
      [ent.entity_id, ent.id, type, type === 'cw_dn' ? 'issue' : 'return', flow.site.id, R, admin.user.id])).rows[0];
    await db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, sort_order) VALUES ($1, $2, $3, $3, 'Good', 0)`, [mv.id, itemId, qty]);
  };
  await move('cw_dn', 10);
  await move('cw_rn', 2);
  asbCode = `PACLINK_${TAG}`;
  // Own approved PAC template: a shard subset may not contain cw-forms, the
  // suite that used to upload one into the shared documents database, and
  // lib_cw_pac_asb_warnings(null, site) is [] by design.
  await db.query(`UPDATE document_types SET is_active = true, updated_at = now() WHERE code = 'B13_PAC'`);
  const save = admin.api.call('post', '/library/form-templates');
  save.field('code', `${TAG}-PAC`);
  save.field('name_en', `${TAG}-PAC form`);
  save.field('doc_code', 'B13_PAC');
  save.field('trigger_task_code', 'A2');
  save.field('numbering_pattern', 'PAC-CW-{REGION}-{YYYY}-{SEQ:4}');
  save.field('reason', 'As-Built PAC link test');
  const created = await save.attach('file', Buffer.from('<html><body><h1>PAC {{doc.ref_no}}</h1>{{#each boq}}{{item_code}}={{qty}};{{/each}}</body></html>', 'utf8'), { filename: 'form.html', contentType: 'text/html' });
  expect(created.status, JSON.stringify(created.body.errors ?? '')).toBe(201);
  pacTemplateId = created.body.id as string;
  const approved = await admin.api.call('post', `/library/form-templates/${pacTemplateId}/approve`, { reason: 'Approved for the test' });
  expect(approved.status).toBe(200);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '"net"'::jsonb WHERE key = 'forms.pac_qty_source'`);
  await db.end();
  await app.close();
});

describe('CW PAC quantities from As-Built (RG-ASB)', () => {
  it('without an As-Built quantity the row is the net DN minus RN, as before', async () => {
    expect(await mine()).toEqual([expect.objectContaining({ item_code: `IT-${TAG}`, qty: '8', remark: '' })]);
  });

  it('the default source is net: an As-Built quantity does not change the printed row, and the warning line names the difference (Q33)', async () => {
    expect((await db.query(`SELECT value #>> '{}' AS v FROM settings WHERE key = 'forms.pac_qty_source'`)).rows[0].v).toBe('net');
    await db.query(`INSERT INTO as_built_items (code, section, name_en, unit, warehouse_item_id, sort_order, is_active) VALUES ($1, 'cw', $2, 'pcs', $3, 999, true) ON CONFLICT (code) DO UPDATE SET section = 'cw', name_en = EXCLUDED.name_en, unit = 'pcs', warehouse_item_id = EXCLUDED.warehouse_item_id, is_active = true`, [asbCode, `As-built ${TAG}`, itemId]);
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'as_built', 'cw_part', $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb)`,
      [flow.site.id, R, admin.user.id, JSON.stringify({ [`q_${asbCode.toLowerCase()}`]: 5 })]);
    expect(await mine()).toEqual([expect.objectContaining({ qty: '8', remark: '' })]);
    await db.query(`UPDATE as_built_items SET is_active = true WHERE code = $1`, [asbCode]);
    await db.query(`UPDATE register_records SET is_current = true, state = 'approved' WHERE register_key = 'as_built' AND site_id = $1`, [flow.site.id]);
    const w = (await db.query(`SELECT lib_cw_pac_asb_warnings($1::uuid, $2::uuid) AS j`, [pacTemplateId, flow.site.id])).rows[0].j;
    expect(w).toEqual([`IT-${TAG}: As-Built 5, net DN - RN 8`]);
    await db.query(`UPDATE register_records SET data = jsonb_build_object($2::text, 8) WHERE register_key = 'as_built' AND site_id = $1`, [flow.site.id, `q_${asbCode.toLowerCase()}`]);
    const same = (await db.query(`SELECT lib_cw_pac_asb_warnings($1::uuid, $2::uuid) AS j`, [pacTemplateId, flow.site.id])).rows[0].j;
    expect(same).toEqual([]);
    await db.query(`DELETE FROM register_records WHERE register_key = 'as_built' AND site_id = $1`, [flow.site.id]);
    await db.query(`DELETE FROM as_built_items WHERE code = $1`, [asbCode]);
  });

  it('with the setting as_built, a linked As-Built item with an approved CW record above 0 replaces the net quantity and says so', async () => {
    await db.query(`UPDATE settings SET value = '"as_built"'::jsonb WHERE key = 'forms.pac_qty_source'`);
    await db.query(`INSERT INTO as_built_items (code, section, name_en, unit, warehouse_item_id, sort_order, is_active) VALUES ($1, 'cw', $2, 'pcs', $3, 999, true) ON CONFLICT (code) DO UPDATE SET section = 'cw', name_en = EXCLUDED.name_en, unit = 'pcs', warehouse_item_id = EXCLUDED.warehouse_item_id, is_active = true`, [asbCode, `As-built ${TAG}`, itemId]);
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'as_built', 'cw_part', $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb)`,
      [flow.site.id, R, admin.user.id, JSON.stringify({ [`q_${asbCode.toLowerCase()}`]: 5 })]);
    expect(await mine()).toEqual([expect.objectContaining({ qty: '5', remark: 'As-Built' })]);
  });

  it('the setting net gives the net quantity again, and a zero As-Built quantity is ignored', async () => {
    await db.query(`UPDATE settings SET value = '"net"'::jsonb WHERE key = 'forms.pac_qty_source'`);
    expect(await mine()).toEqual([expect.objectContaining({ qty: '8', remark: '' })]);
    await db.query(`UPDATE register_records SET data = jsonb_build_object($2::text, 0) WHERE register_key = 'as_built' AND site_id = $1`, [flow.site.id, `q_${asbCode.toLowerCase()}`]);
    expect(await mine()).toEqual([expect.objectContaining({ qty: '8', remark: '' })]);
  });

  it('the Settings door reads and saves forms.pac_qty_source with a reason, a version and an audit row', async () => {
    const cur = await admin.api.call('get', '/warehouse/pac-settings');
    expect(cur.status).toBe(200);
    expect(cur.body.qty_source).toBe('net');
    expect((await admin.api.call('put', '/warehouse/pac-settings', { qty_source: 'net' })).status).toBe(422);
    expect((await admin.api.call('put', '/warehouse/pac-settings', { qty_source: 'other', reason: 'bad source test' })).status).toBe(422);
    expect((await admin.api.call('put', '/warehouse/pac-settings', { qty_source: 'net', reason: 'stale test' }, { 'If-Match': '"99"' })).status).toBe(412);
    const saved = await admin.api.call('put', '/warehouse/pac-settings', { qty_source: 'net', reason: 'PAC from delivery notes' }, { 'If-Match': `"${cur.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.qty_source).toBe('net');
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pac_qty_source_update'`)).rows[0].n).toBeGreaterThan(0);
    expect((await admin.api.call('put', '/warehouse/pac-settings', { qty_source: 'net', reason: 'Back to the default source' })).status).toBe(200);
  });
});
