import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 2892 (MSG-1 GAP-6): the outbound event call_logged in the existing outbound engine. outbound_event_kinds lists it;
 * with the outbound switch off, a new call log writes no delivery and the write goes through; with the switch on and an active
 * destination listing the event, one delivery row per destination carries ids, a time and a link path only (no names, text or
 * phone numbers).
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const newCall = () =>
  db.query(`INSERT INTO call_logs (user_id, direction, number, outcome) VALUES ($1, 'out', '5551234', 'answered') RETURNING id`, [adminId]);

describe('call_logged outbound event (2892)', () => {
  it('lists the kind and stays quiet while the outbound switch is off', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const kinds = (await db.query('SELECT outbound_event_kinds() AS k')).rows[0]!.k as string[];
    expect(kinds).toContain('call_logged');
    const before = (await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries WHERE event = 'call_logged'`)).rows[0]!.n as number;
    const id = (await newCall()).rows[0]!.id as string;
    expect(id).toBeTruthy();
    const after = (await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries WHERE event = 'call_logged'`)).rows[0]!.n as number;
    expect(after).toBe(before);
    await db.query('ROLLBACK');
  });

  it('delivers a payload of ids, a time and a link to an active destination that lists the event', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(`INSERT INTO outbound_destinations (id, kind, label, target, events, active) VALUES (gen_random_uuid(), 'email', 'ops', 'ops@example.com', ARRAY['call_logged'], true)`);
    await db.query(`INSERT INTO outbound_destinations (id, kind, label, target, events, active) VALUES (gen_random_uuid(), 'email', 'other', 'other@example.com', ARRAY['meeting_logged'], true)`);
    await db.query('SELECT admin_save_outbound_enabled(true, $1, NULL::int) AS j', ['test the event']);
    const callId = (await newCall()).rows[0]!.id as string;
    const rows = (await db.query(`SELECT payload FROM outbound_deliveries WHERE event = 'call_logged'`)).rows as { payload: Record<string, unknown> }[];
    expect(rows.length).toBe(1);
    const pl = rows[0]!.payload;
    expect(pl.call_id).toBe(callId);
    expect(pl.link).toBe('/calls');
    expect(Object.keys(pl).sort()).toEqual(['at', 'call_id', 'direction', 'event', 'link', 'site_id']);
    expect(JSON.stringify(pl)).not.toContain('5551234');
    await db.query('ROLLBACK');
  });
});
