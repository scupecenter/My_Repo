import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * ERP-FM-38 partial (migration 9788): the confirmed OUTBOUND delivery age on the health read. outbound_lag_seconds is
 * the whole seconds since the link's last delivery the signed integration_send job marked sent, NULL when the link has
 * never delivered. It is not an overall sync lag: inbound is not covered. The read gate, the audit row per read and
 * every other field of the 9575 door are unchanged. Live authorized reads carry the key (null = never delivered);
 * the signed integration_health job's result omits it, so the persisted health snapshot and Links responses keep
 * their 9575 shape.
 *
 * Clock: every fixture and read runs inside ONE transaction, so now() is the transaction timestamp at insert and at
 * read; the age assertions are exact, with no wall-clock tolerance.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('ERP-FM-38 (partial): outbound delivery age on the health read (9788)', () => {
  it('sent_at age, null when none, isolated per link, normal reads and audit', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const mkLink = async (code: string) => (await db.query(
      `SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'Add the test link', NULL) AS j`,
      [JSON.stringify({ code, label: code, channel: 'rest', registers: [] })])).rows[0].j as J;
    const health = async (id: string) =>
      (await db.query(`SELECT integration_link_health_json($1::uuid) AS j`, [id])).rows[0].j as J;
    const addDelivery = (id: string, status: string, sentMinutesAgo: number | null) => db.query(
      `INSERT INTO integration_deliveries (link_id, op, payload, status, sent_at)
       VALUES ($1::uuid, 'update', '{}'::jsonb, $2, CASE WHEN $3::int IS NULL THEN NULL ELSE now() - ($3 || ' minutes')::interval END)`,
      [id, status, sentMinutesAgo]);
    const auditReads = async (id: string) => (await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_feed_read' AND entity_id = 'link_health' AND after ->> 'link_id' = $1::text`,
      [id])).rows[0].n as number;

    // normal age: the last confirmed delivery went out 90 minutes ago (exact: one transaction timestamp)
    const a = await mkLink('lag-a');
    await addDelivery(a.id, 'sent', 90);
    const ha = await health(a.id);
    expect(ha.outbound_lag_seconds).toBe(5400);

    // only sent rows count: a newer queued retry and a dead letter do not move the base
    await addDelivery(a.id, 'queued', null);
    await addDelivery(a.id, 'dead', 10);
    expect((await health(a.id)).outbound_lag_seconds).toBe(5400);

    // a newer confirmed delivery does: sent 30 minutes ago wins
    await addDelivery(a.id, 'sent', 30);
    expect((await health(a.id)).outbound_lag_seconds).toBe(1800);

    // a second link with its own distinct timestamp: 45 minutes; a's age is unchanged (no cross-link bleed)
    const c = await mkLink('lag-c');
    await addDelivery(c.id, 'sent', 45);
    expect((await health(c.id)).outbound_lag_seconds).toBe(2700);
    expect((await health(a.id)).outbound_lag_seconds).toBe(1800);

    // unknown: never delivered -> null; a link with only a queued delivery -> null
    const b = await mkLink('lag-b');
    const hb = await health(b.id);
    expect(hb).toHaveProperty('outbound_lag_seconds', null);
    const d = await mkLink('lag-d');
    await addDelivery(d.id, 'queued', null);
    expect((await health(d.id)).outbound_lag_seconds).toBeNull();

    // the journal-based last_success_at keeps its own meaning (untouched): b has no runs at all
    expect(hb.last_success_at).toBeNull();

    // per-link audit: a direct read writes one audit row for that link; the aggregate writes none
    const n0 = await auditReads(a.id);
    await health(a.id);
    expect(await auditReads(a.id)).toBe(n0 + 1);
    const agg = (await db.query(`SELECT integration_health_json() AS j`)).rows[0].j as J;
    expect(await auditReads(a.id)).toBe(n0 + 1);
    const links = agg.links as J[];
    expect(links.find((x) => x.link_id === a.id)!.outbound_lag_seconds).toBe(1800);
    expect(links.find((x) => x.link_id === b.id)!.outbound_lag_seconds).toBeNull();

    // Ordinary read only: a synthetic unknown ID returns SQL null. HTTP is verified separately.
    const missing = '3f6b6a0e-4f3a-4a3b-9c0d-1e2f3a4b5c6d';
    expect(await health(missing)).toBeNull();

    await db.query('ROLLBACK');
  }, 120_000);
});
