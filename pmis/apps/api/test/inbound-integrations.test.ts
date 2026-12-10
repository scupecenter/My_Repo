import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4084 (inbound integrations, links review gap 12). A source is off and in dry run by default; the doors need admin.settings; the receiver door
 * logs, refuses a replay, a stopped source, the rate and the daily cap; a dry run makes no draft; a live source makes one entry draft with the mapped fields.
 * Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('inbound integrations (migration 4084)', () => {
  it('is off by default, maps a body, logs every request, refuses replays and caps, and opens one entry draft only when live', async () => {
    const reg = (await db.query(`SELECT d.register_key, d.site_scoped, f.code AS field FROM register_definitions d
        JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
       WHERE d.record_types = ARRAY[]::text[] ORDER BY d.site_scoped, d.register_key, f.sort_order, f.code LIMIT 1`)).rows[0] as { register_key: string; site_scoped: boolean; field: string } | undefined;
    expect(reg, 'a register with a plain text field').toBeTruthy();
    const r = reg!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = r.site_scoped ? await makeSite(db, REGION, { prefix: 'INB' }) : null;
    const sid = randomUUID();
    const save = async (over: Partial<{ map: unknown; enabled: boolean; dry: boolean; cap: number; rate: number; ips: string[]; reason: string }> = {}) =>
      (await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-feed', 'ERP feed', $2, NULL, $3::uuid, $4::jsonb, $5, $6, $7, $8, $9::text[], $10, NULL) AS j`,
        [sid, r.register_key, site?.id ?? null, JSON.stringify(over.map ?? [{ from: 'po.number', to: r.field }]), over.enabled ?? false, over.dry ?? true, over.cap ?? 200, over.rate ?? 60, over.ips ?? [], over.reason ?? 'Add the test source'])).rows[0].j as J;

    // validation
    await fails(() => save({ map: [{ from: 'a', to: 'no_such_field' }] }), /./);
    await fails(() => save({ map: [{ from: 'a b', to: r.field }] }), /./);
    await fails(() => save({ ips: ['not an address'] }), /./);
    await fails(() => save({ cap: 0 }), /./);
    await fails(() => save({ reason: 'x' }), /./);
    const first = await save();
    const src = (first.sources as J[]).find((x) => x.id === sid)!;
    expect(src).toMatchObject({ enabled: false, dry_run: true, keys: [] });
    await fails(() => save({ enabled: true }), /./);                  // no key yet

    await db.query(`SELECT admin_inbound_add_key($1::uuid, $2::uuid, 'ik_0123456789abcdef', 'v1:test', NULL, 'Add a test key') AS j`, [sid, randomUUID()]);
    await save({ enabled: true });
    const found = (await db.query(`SELECT inbound_source_for('erp-feed') AS j`)).rows[0].j as J;
    expect(found).toMatchObject({ enabled: true });
    expect(found.keys).toHaveLength(1);
    expect((await db.query(`SELECT inbound_source_for('nope') AS j`)).rows[0].j).toBeNull();

    // dry run: logged, mapped, no draft
    const draftsBefore = ((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = $1`, [r.register_key])).rows[0].n) as number;
    const recv = async (nonce: string, body: unknown, key = 'ik_0123456789abcdef') =>
      (await db.query(`SELECT set_config('app.job_name', 'inbound_receive', true)`)) && (await db.query(`SELECT inbound_receive($1::uuid, $2, '203.0.113.7', $3, 'abc', $4::jsonb) AS j`, [sid, key, nonce, JSON.stringify(body)])).rows[0].j as J;
    const dry = await recv('nonce-dry-0001', { po: { number: 'PO-77' } });
    expect(dry).toMatchObject({ http: 202, status: 'dry_run' });
    expect(((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = $1`, [r.register_key])).rows[0].n)).toBe(draftsBefore);
    expect((await db.query(`SELECT mapped FROM inbound_requests WHERE id = $1`, [dry.request_id])).rows[0].mapped).toEqual({ [r.field]: 'PO-77' });
    expect((await recv('nonce-dry-0001', { po: { number: 'PO-77' } }))).toMatchObject({ http: 409, reason: 'replay' });
    expect((await recv('nonce-dry-0002', { other: 1 }))).toMatchObject({ http: 422, status: 'rejected', reason: 'nothing_mapped' });
    expect((await recv('bad', { po: { number: 'x' } }))).toMatchObject({ http: 400, reason: 'bad_nonce' });

    // the test button writes nothing
    const pv = (await db.query(`SELECT admin_inbound_preview($1::uuid, '{"po":{"number":"PO-5"}}'::jsonb) AS j`, [sid])).rows[0].j as J;
    expect(pv).toMatchObject({ dry_run: true, mapped: { [r.field]: 'PO-5' }, errors: [] });

    // live: one entry draft, never submitted
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-feed', 'ERP feed', $2, NULL, $3::uuid, $4::jsonb, true, false, 200, 60, '{}'::text[], 'Go live in the test', NULL)`,
      [sid, r.register_key, site?.id ?? null, JSON.stringify([{ from: 'po.number', to: r.field }])]);
    const live = await recv('nonce-live-0001', { po: { number: 'PO-88' } });
    expect(live).toMatchObject({ http: 202, status: 'accepted' });
    const rec = (await db.query(`SELECT state, data FROM register_records WHERE id = $1`, [(await db.query(`SELECT record_id FROM inbound_requests WHERE id = $1`, [live.request_id])).rows[0].record_id])).rows[0];
    expect(rec.state).toBe('entry');
    expect(rec.data[r.field]).toBe('PO-88');

    // the log shows accepted and rejected, never a secret
    const log = ((await db.query(`SELECT admin_inbound_requests($1::uuid, 50) AS j`, [sid])).rows[0].j as J[]);
    expect(log.map((x) => x.status)).toEqual(expect.arrayContaining(['accepted', 'dry_run', 'rejected']));
    expect(JSON.stringify(log)).not.toMatch(/v1:test/);

    // the daily cap and a stopped source
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'erp-feed', 'ERP feed', $2, NULL, $3::uuid, $4::jsonb, true, false, 1, 60, '{}'::text[], 'Cap of one in the test', NULL)`,
      [sid, r.register_key, site?.id ?? null, JSON.stringify([{ from: 'po.number', to: r.field }])]);
    expect(await recv('nonce-cap-0001', { po: { number: 'PO-99' } })).toMatchObject({ http: 429, reason: 'daily_cap' });

    // the address allowlist, and a revoked last key switches the source off
    expect((await db.query(`SELECT inbound_ip_ok(ARRAY['203.0.113.0/24'], '203.0.113.7') AS ok`)).rows[0].ok).toBe(true);
    expect((await db.query(`SELECT inbound_ip_ok(ARRAY['203.0.113.0/24'], '198.51.100.1') AS ok`)).rows[0].ok).toBe(false);
    expect((await db.query(`SELECT inbound_ip_ok(ARRAY[]::text[], '198.51.100.1') AS ok`)).rows[0].ok).toBe(true);
    const after = (await db.query(`SELECT admin_inbound_revoke_key('ik_0123456789abcdef', 'Revoke in the test') AS j`)).rows[0].j as J;
    expect((after.sources as J[]).find((x) => x.id === sid)).toMatchObject({ enabled: false });
    expect(await recv('nonce-off-0001', { po: { number: 'PO-1' } })).toMatchObject({ http: 403, reason: 'source_off' });
    await db.query('ROLLBACK');
  });

  it('the app role cannot read or write the inbound tables directly (C3: app_grants revoke)', async () => {
    // A denied statement aborts its transaction, so every probe runs in its own: ROLLBACK also undoes the SET ROLE.
    for (const t of ['inbound_sources', 'inbound_keys', 'inbound_requests']) {
      for (const sql of [
        `SELECT count(*) FROM ${t}`,
        `INSERT INTO ${t} DEFAULT VALUES`,
        `UPDATE ${t} SET id = id`,
        `DELETE FROM ${t}`,
      ]) {
        await db.query('BEGIN');
        await db.query('SET ROLE pmis_app');
        try {
          await expect(db.query(sql)).rejects.toThrow(/permission denied/);
        } finally {
          await db.query('ROLLBACK');
          await db.query('RESET ROLE');
        }
      }
    }
  });
});

describe('L-8 (9317): rejections past the 2000/day flood guard move an aggregate counter', () => {
  it('mirror identity, the counter table is closed to PUBLIC and the reset owner, and the cap counts instead of dropping silently', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9317_l8_inbound_reject_overflow', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '9317_l8_inbound_reject_overflow.sql'), 'utf8');
    expect(mig).toBe(mirror);
    const app_role = (await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount;
    if (app_role) expect((await db.query(`SELECT has_table_privilege('pmis_app', 'public.inbound_reject_overflow', 'SELECT') AS r`)).rows[0].r).toBe(false);

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const sid = randomUUID();
    await db.query(`INSERT INTO inbound_sources (id, code, label, register_key, enabled) VALUES ($1, 'l8-feed', 'L-8 feed', (SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1), false)`, [sid]);
    // fill the day to the cap directly, then two more rejections must move the counter, not the log
    await db.query(`INSERT INTO inbound_requests (source_id, status, reason) SELECT $1, 'rejected', 'flood' FROM generate_series(1, 2000)`, [sid]);
    await db.query(`SELECT set_config('app.job_name', 'inbound_receive', false)`);
    await db.query(`SELECT inbound_reject($1, 'ik_0000000000000000', '198.51.100.9', 'rate_limited')`, [sid]);
    await db.query(`SELECT inbound_reject($1, 'ik_0000000000000000', '198.51.100.9', 'replay')`, [sid]);
    expect((await db.query(`SELECT count(*)::int AS n FROM inbound_requests WHERE source_id = $1`, [sid])).rows[0].n).toBe(2000);
    const o = (await db.query(`SELECT dropped, last_reason FROM inbound_reject_overflow WHERE source_id = $1`, [sid])).rows[0];
    expect(o).toMatchObject({ dropped: 2, last_reason: 'replay' });
    const planDef = (await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`)).rows[0].d;
    expect(planDef).toContain('inbound_reject_overflow');
    await db.query('ROLLBACK');
  }, 120000);
});
