import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * PMO-08 (migration 9793): the link silence (9780, POST /integration/links/:id/silence) is honoured by the alert
 * surfaces. A silenced link's health alerts stay quiet until the timestamp: the live health read carries
 * 'silenced' + 'silenced_until', and the credential-expiry radar leaves the silenced link's identities and its
 * bound sources' keys out of the alert list. The signed integration_health job's health result omits both keys,
 * so the persisted health snapshot keeps its exact 9575 shape (the 9788 visibility boundary). Silencing itself
 * is unchanged: a past timestamp is refused, a reason is required, and the silence writes one audit row.
 *
 * Clock: every fixture and read runs inside ONE transaction, so now() is the transaction timestamp at insert and
 * at read; the silence window (+2 hours) and the expiry window (+2 days, inside the 14-day warn default) are
 * exact, with no wall-clock tolerance.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('PMO-08: link silence is honoured by health and the expiry radar (9793)', () => {
  it('silence past refused; live health carries the silence, job health omits it; radar excludes, then restores', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp = /./) => {
      await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
    };
    const reg = (await db.query(`SELECT d.register_key, f.code AS field FROM register_definitions d
        JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
       WHERE d.record_types = ARRAY[]::text[] ORDER BY d.site_scoped, d.register_key, f.sort_order, f.code LIMIT 1`)).rows[0] as { register_key: string; field: string };
    const mkLink = async (code: string) => (await db.query(
      `SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'Add the test link', NULL) AS j`,
      [JSON.stringify({ code, label: code, channel: 'rest', registers: [] })])).rows[0].j as J;
    const health = async (id: string) =>
      (await db.query(`SELECT integration_link_health_json($1::uuid) AS j`, [id])).rows[0].j as J;
    const radar = async () =>
      (await db.query(`SELECT integration_credentials_expiring() AS j`)).rows[0].j as J;
    const mkIdentity = async (linkId: string, hash: string) => (await db.query(
      `SELECT admin_save_integration_identity(NULL::uuid, $1::uuid, 'silence bot', '{}'::text[], now() + interval '2 days', '{}'::text[], $2, 'Add the test identity') AS j`,
      [linkId, hash])).rows[0].j as J;

    // two links with expiring identities; a source bound to the first, with an expiring key
    const a = await mkLink('silence-a');
    const b = await mkLink('silence-b');
    await mkIdentity(a.id, 'a897f49d033954dfd3aa758c0c13d55a038f7ab0efcbe38e0417cce8e30549c1');
    await mkIdentity(b.id, 'cfc65324a2f82e83f6be14182da070b9e96f077163b6be0fdbbf754dc79ae455');
    const srcId = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    await db.query(`INSERT INTO inbound_sources (id, code, label, register_key, field_map, enabled, dry_run)
      VALUES ($1::uuid, 'erp-silence', 'ERP silence', $2, $3::jsonb, true, false)`, [srcId, reg.register_key, JSON.stringify([{ from: 'v', to: reg.field }])]);
    await db.query(`SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, 'create', NULL, false, 'Bind the test source', (SELECT rev FROM inbound_sources WHERE id = $1::uuid))`, [srcId, a.id]);
    await db.query(`INSERT INTO inbound_keys (id, source_id, key_id, secret_enc, expires_at, created_by)
      VALUES (gen_random_uuid(), $1::uuid, 'ik_0123456789abcdef', 'enc:test', now() + interval '2 days', $2::uuid)`, [srcId, adminId]);

    // radar baseline: both identities and the key are listed (inside the 14-day warn window)
    const r0 = await radar();
    expect((r0.identities as J[]).some((x) => x.link_id === a.id)).toBe(true);
    expect((r0.identities as J[]).some((x) => x.link_id === b.id)).toBe(true);
    expect((r0.inbound_keys as J[]).some((x) => x.source_id === srcId)).toBe(true);

    // a past timestamp is refused; the silence itself writes one audit row
    await fails(() => db.query(`SELECT admin_silence_integration_link($1::uuid, now() - interval '1 hour', 'past')`, [a.id]));
    const aud0 = (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_link_silenced'`)).rows[0].n as number;
    const sil = (await db.query(`SELECT admin_silence_integration_link($1::uuid, now() + interval '2 hours', 'test silence') AS j`, [a.id])).rows[0].j as J;
    expect(sil.silenced_until).toBeTruthy();
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_link_silenced'`)).rows[0].n).toBe(aud0 + 1);
    const pol = (await db.query(`SELECT integration_link_policies_json($1::uuid) AS j`, [a.id])).rows[0].j as J;
    expect(pol.silenced_until).toBeTruthy();

    // live health carries the silence; the unsilenced link reads false/null
    const ha = await health(a.id);
    expect(ha).toMatchObject({ silenced: true });
    expect(ha.silenced_until).toBeTruthy();
    const hb = await health(b.id);
    expect(hb).toMatchObject({ silenced: false, silenced_until: null });

    // the signed health job's result omits both keys: the persisted snapshot keeps its shape
    await beginAs(db, adminId, { jobName: 'integration_health' });
    const hj = await health(a.id);
    expect(hj).not.toHaveProperty('silenced');
    expect(hj).not.toHaveProperty('silenced_until');
    await beginAs(db, adminId);

    // the radar stays quiet for the silenced link only: its identity and key drop out, the other link stays
    const r1 = await radar();
    expect((r1.identities as J[]).some((x) => x.link_id === a.id)).toBe(false);
    expect((r1.identities as J[]).some((x) => x.link_id === b.id)).toBe(true);
    expect((r1.inbound_keys as J[]).some((x) => x.source_id === srcId)).toBe(false);

    // once the silence lapses (cleared here), the credentials are listed again and the health reads unsilenced
    await db.query(`UPDATE integration_links SET silenced_until = NULL WHERE id = $1::uuid`, [a.id]);
    const r2 = await radar();
    expect((r2.identities as J[]).some((x) => x.link_id === a.id)).toBe(true);
    expect((r2.inbound_keys as J[]).some((x) => x.source_id === srcId)).toBe(true);
    expect(await health(a.id)).toMatchObject({ silenced: false, silenced_until: null });

    await db.query('ROLLBACK');
  }, 120_000);
});
