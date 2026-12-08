import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4086 (inbound integrations, attachments). A file of an accepted push is HELD, never stored on a record, and a person attaches or discards it.
 * (Same setup as inbound-extensions.test.ts.) Before: migration 4085 (inbound integrations, extensions). A source can stage a CHANGE to an existing record found by a match field; a person applies or declines it.
 * User fields are mapped by e-mail address and team fields by team name. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

const KEY = 'ik_0123456789abcdef';

/** A source in a register with two plain text fields, switched on and live; returns the helpers. */
async function setup() {
  const reg = (await db.query(`SELECT d.register_key, d.site_scoped, array_agg(f.code ORDER BY f.sort_order, f.code) AS fields FROM register_definitions d
      JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
     WHERE d.record_types = ARRAY[]::text[] GROUP BY d.register_key, d.site_scoped HAVING count(*) >= 2 ORDER BY d.site_scoped, d.register_key LIMIT 1`)).rows[0] as { register_key: string; site_scoped: boolean; fields: string[] } | undefined;
  expect(reg, 'a register with two plain text fields').toBeTruthy();
  const r = reg!;
  const [key, note] = r.fields as [string, string];
  await db.query('BEGIN');
  await beginAs(db, adminId);
  // inbound_store_file / inbound_files_purge need the verified 'inbound_receive' job context (Claude-audit gate in 4086); the superuser test session names it with the plain setting (legacy path).
  await db.query(`SELECT set_config('app.job_name', 'inbound_receive', true)`);
  const site = r.site_scoped ? await makeSite(db, REGION, { prefix: 'INX' }) : null;
  const sid = randomUUID();
  const map = JSON.stringify([{ from: 'po.number', to: key }, { from: 'po.note', to: note }]);
  const save = async (dry: boolean) => db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-upd', 'ERP update', $2, NULL, $3::uuid, $4::jsonb, true, $5, 200, 60, '{}'::text[], 'Source for the test', NULL)`,
    [sid, r.register_key, site?.id ?? null, map, dry]);
  await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-upd', 'ERP update', $2, NULL, $3::uuid, $4::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL)`, [sid, r.register_key, site?.id ?? null, map]);
  await db.query(`SELECT admin_inbound_add_key($1::uuid, $2::uuid, '${KEY}', 'v1:test', NULL, 'Add a test key')`, [sid, randomUUID()]);
  await save(false);
  const recv = async (nonce: string, body: unknown) =>
    (await db.query(`SELECT inbound_receive($1::uuid, $2, '203.0.113.7', $3, 'abc', $4::jsonb) AS j`, [sid, KEY, nonce, JSON.stringify(body)])).rows[0].j as J;
  const recordOf = async (req: string) => (await db.query(`SELECT record_id FROM inbound_requests WHERE id = $1`, [req])).rows[0].record_id as string;
  return { r, key, note, sid, save, recv, recordOf };
}


const sha = (c: string) => c.repeat(64).slice(0, 64);

describe('inbound integrations, attachments (migration 4086)', () => {
  it('holds a file of an accepted push, refuses an unknown push, a duplicate, a sixth file and a bad name, and discards one', async () => {
    const { sid, recv, recordOf } = await setup();
    const push = await recv('nonce-fil-0001', { po: { number: 'PO-FILE', note: 'with files' } });
    expect(push).toMatchObject({ http: 202, status: 'accepted' });
    const rec = await recordOf(push.request_id);
    const store = async (nonce: string, name: string, c: string, bytes = Buffer.from('hello')) =>
      (await db.query(`SELECT inbound_store_file($1::uuid, $2, $3, $4, $5::bytea) AS j`, [sid, nonce, name, sha(c), bytes])).rows[0].j as J;
    const first = await store('nonce-fil-0001', 'drawing.pdf', 'a');
    expect(first).toMatchObject({ http: 202, status: 'held' });
    expect(await store('nonce-fil-0001', 'drawing.pdf', 'a')).toMatchObject({ http: 409, reason: 'duplicate' });
    expect(await store('no-such-push-1', 'drawing.pdf', 'b')).toMatchObject({ http: 404, reason: 'unknown_push' });
    expect(await store('nonce-fil-0001', 'a/b.pdf', 'c')).toMatchObject({ http: 422, reason: 'bad_name' });
    for (const bad of ['..', '.', '..\\x.pdf', 'a\nb.pdf', 'x'.repeat(121)]) expect(await store('nonce-fil-0001', bad, 'e')).toMatchObject({ http: 422, reason: 'bad_name' });
    expect(await store('nonce-fil-0001', 'big.pdf', 'f', Buffer.alloc(8388609))).toMatchObject({ http: 413, reason: 'file_size' });
    expect(await store('nonce-fil-0001', 'ok.pdf', 'd', Buffer.alloc(0))).toMatchObject({ http: 413, reason: 'file_size' });
    for (const c of ['1', '2', '3', '4']) expect(await store('nonce-fil-0001', `f${c}.pdf`, c)).toMatchObject({ http: 202 });
    expect(await store('nonce-fil-0001', 'sixth.pdf', '5')).toMatchObject({ http: 429, reason: 'too_many_files' });

    // nothing is on the record yet; the list shows the held files without their bytes
    const list = (await db.query(`SELECT admin_inbound_files($1::uuid, 50) AS j`, [sid])).rows[0].j as J[];
    expect(list).toHaveLength(5);
    expect(list.every((x) => x.status === 'held' && x.record_id === rec && !('data' in x))).toBe(true);

    // the bytes can be read for the attach step, then a discard drops them
    const got = (await db.query(`SELECT * FROM admin_inbound_file_data($1::uuid)`, [first.file_id])).rows[0];
    expect(got.name).toBe('drawing.pdf');
    expect(Buffer.from(got.data).toString()).toBe('hello');
    await db.query('SAVEPOINT s');
    await expect(db.query(`SELECT admin_inbound_file_decide($1::uuid, 'discarded', NULL, 'x')`, [first.file_id])).rejects.toThrow(/./);
    await db.query('ROLLBACK TO s');
    expect((await db.query(`SELECT admin_inbound_file_decide($1::uuid, 'discarded', NULL, 'Not needed in the test') AS j`, [first.file_id])).rows[0].j).toMatchObject({ status: 'discarded' });
    expect((await db.query(`SELECT count(*)::int AS n FROM admin_inbound_file_data($1::uuid)`, [first.file_id])).rows[0].n).toBe(0);
    expect((await db.query(`SELECT data FROM inbound_files WHERE id = $1`, [first.file_id])).rows[0].data).toBeNull();
    await db.query('ROLLBACK');
  });

  it('purges held files older than 30 days (bytes gone, row kept) and keeps younger ones', async () => {
    const { sid, recv } = await setup();
    const push = await recv('nonce-fil-0002', { po: { number: 'PO-PURGE', note: 'old files' } });
    expect(push).toMatchObject({ http: 202 });
    const st = async (name: string, c: string) =>
      (await db.query(`SELECT inbound_store_file($1::uuid, 'nonce-fil-0002', $2, $3, $4::bytea) AS j`, [sid, name, sha(c), Buffer.from('x')])).rows[0].j as J;
    const old = await st('old.pdf', 'a');
    const young = await st('young.pdf', 'b');
    await db.query(`UPDATE inbound_files SET created_at = now() - interval '31 days' WHERE id = $1`, [old.file_id]);
    expect((await db.query(`SELECT inbound_files_purge() AS n`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT status, data FROM inbound_files WHERE id = $1`, [old.file_id])).rows[0]).toMatchObject({ status: 'purged', data: null });
    expect((await db.query(`SELECT status FROM inbound_files WHERE id = $1`, [young.file_id])).rows[0].status).toBe('held');
    await db.query('ROLLBACK');
  });

  it('the app role cannot call inbound_store_file or inbound_files_purge without the verified job context (4086 gate)', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT inbound_store_file(gen_random_uuid(), 'nonce-gate-01', 'a.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '\\x01'::bytea)`)).rejects.toThrow(/inbound_receive job context/);
      await expect(db.query(`SELECT inbound_files_purge()`)).rejects.toThrow(/inbound_receive job context/);
      // a plain setting does not stand in for the signed context
      await db.query(`SELECT set_config('app.job_name', 'inbound_receive', false)`);
      await expect(db.query(`SELECT inbound_files_purge()`)).rejects.toThrow(/inbound_receive job context/);
    } finally {
      await db.query(`SELECT set_config('app.job_name', '', false)`);
      await db.query('RESET ROLE');
    }
  });
});
