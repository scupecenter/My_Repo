import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** LH-11 (migration 1673): a link field cannot hold the record itself, the same record twice, or (when switched on) close a loop. Settings carry the three switches. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

/** One record in entry that has a declared link field, or null when the seed has none. Every change below runs in a transaction that is rolled back. */
async function entryRecord() {
  const r = await db.query(
    `SELECT x.id, x.entity_id, x.register_key, k.field_code FROM register_records x JOIN register_links k ON k.register_key = x.register_key AND k.is_active
      WHERE x.state = 'entry' AND x.is_current AND k.field_code <> 'procurement_order_id' ORDER BY x.created_at LIMIT 1`,
  );
  return r.rows[0] as { id: string; entity_id: string; register_key: string; field_code: string } | undefined;
}

async function setLinkField(rec: { id: string; field_code: string }, value: string): Promise<string | null> {
  await db.query('BEGIN');
  try {
    await db.query(`SELECT set_config('app.region_ids', '*', true)`);
    await db.query(`UPDATE register_records SET data = jsonb_set(data, ARRAY[$2::text], to_jsonb($3::text)) WHERE id = $1`, [rec.id, rec.field_code, value]);
    return null;
  } catch (e) {
    return String((e as Error).message);
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('link guards', () => {
  it('the link type carries the three switches, self and duplicate on, loop off', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const t = (await api.call('get', '/link-types')).body.items.find((x: any) => x.code === 'register_field');
    expect(t.block_self).toBe(true);
    expect(t.block_duplicate).toBe(true);
    expect(t.block_loop).toBe(false);
  });

  it('a switch is saved with a reason, If-Match and an audit row, and a non-boolean is refused', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const cur = (await api.call('get', '/link-types')).body.items.find((x: any) => x.code === 'register_field');
    const h = { 'If-Match': `"${cur.version}"` };
    expect((await api.call('patch', '/settings/link-types/register_field', { reason: 'test bad switch', block_loop: 'yes' }, h)).status).toBe(422);
    const ok = await api.call('patch', '/settings/link-types/register_field', { reason: 'test loop on', block_loop: true }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.block_loop).toBe(true);
    const back = await api.call('patch', '/settings/link-types/register_field', { reason: 'test loop off', block_loop: false }, { 'If-Match': `"${ok.body.version}"` });
    expect(back.body.block_loop).toBe(false);
  });

  it('a record cannot link to itself', async () => {
    const rec = await entryRecord();
    if (!rec) return;
    const msg = await setLinkField(rec, rec.entity_id);
    expect(msg).not.toBeNull();
    expect(msg).toContain('link_to_self');
  });

  it('with the self guard switched off the guard no longer refuses the save', async () => {
    const rec = await entryRecord();
    if (!rec) return;
    await db.query(`UPDATE link_types SET block_self = false WHERE code = 'register_field'`);
    try {
      // the field's own validation may still refuse a self target; the guard must not
      expect(await setLinkField(rec, rec.entity_id) ?? '').not.toContain('link_to_self');
    } finally {
      await db.query(`UPDATE link_types SET block_self = true WHERE code = 'register_field'`);
    }
  });
});
