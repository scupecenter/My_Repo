import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 9999981 (carrier #4504): outbound deliveries and the M365
 * decision queue are not parallel queues any more. Their rows and doors
 * live on the one automation_event_outbox, distinguished by
 * delivery_queue, and automation_outbox_drain never consumes them.
 */
describe('outbox delivery unification (9999981)', () => {
  it('mirror is byte-identical and the migration drops both legacy tables', () => {
    const root = join(__dirname, '..', '..', '..');
    const migration = readFileSync(
      join(root, 'apps/api/prisma/migrations/202701021421_outbox_delivery_unification/migration.sql'),
      'utf8',
    );
    expect(readFileSync(join(root, 'db/sql/202701021421_outbox_delivery_unification.sql'), 'utf8'))
      .toBe(migration);
    expect(migration).toContain('DROP TABLE public.outbound_deliveries;');
    expect(migration).toContain('DROP TABLE public.m365_decision_queue;');
    expect(migration).toContain("delivery_queue = 'outbound'");
    expect(migration).toContain("delivery_queue = 'm365'");
    // The drain, bus JSON and replay door exclude delivery rows.
    expect(migration).toContain('x.delivery_queue IS NULL AND x.status =');
    expect(migration).toContain('e.delivery_queue IS NULL AND e.status =');
  });

  it('legacy tables are gone, delivery columns/FKs/triggers live on the outbox', async () => {
    const db = await superDb();
    try {
      const tables = (await db.query(
        `SELECT to_regclass('public.outbound_deliveries') AS o,
                to_regclass('public.m365_decision_queue') AS m,
                to_regclass('public.automation_event_outbox') AS x`,
      )).rows[0];
      expect(tables.o).toBeNull();
      expect(tables.m).toBeNull();
      expect(tables.x).not.toBeNull();
      const cols = (await db.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'automation_event_outbox'`,
      )).rows.map((r: { column_name: string }) => r.column_name);
      for (const c of ['delivery_queue', 'delivery_event', 'destination_id', 'channel',
        'recipient_id', 'notification_id', 'payload', 'provider_message_id',
        'held_since', 'last_status', 'sent_at', 'requeues',
        'm365_kind', 'decision_id', 'meeting_id', 'note', 'link_id']) {
        expect(cols).toContain(c);
      }
      const fks = (await db.query(
        `SELECT confrelid::regclass::text AS target FROM pg_constraint
          WHERE conrelid = 'public.automation_event_outbox'::regclass AND contype = 'f'`,
      )).rows.map((r: { target: string }) => r.target);
      expect(fks).toContain('outbound_destinations');
      expect(fks).toContain('connect_meeting_decisions');
      expect(fks).toContain('m365_file_links');
      const triggers = (await db.query(
        `SELECT tgname FROM pg_trigger
          WHERE tgrelid = 'public.automation_event_outbox'::regclass AND NOT tgisinternal`,
      )).rows.map((r: { tgname: string }) => r.tgname);
      expect(triggers).toContain('a_outbound_deliveries_fill');
      expect(triggers).toContain('m_delivery_outbox_stamp');
      expect(triggers).toContain('z_outbound_suppression_guard');
      const rls = (await db.query(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
          WHERE oid = 'public.automation_event_outbox'::regclass`,
      )).rows[0];
      expect(rls.relrowsecurity).toBe(true);
      expect(rls.relforcerowsecurity).toBe(true);
      // No stored function still reads or writes a legacy queue table.
      const legacy = (await db.query(
        `SELECT p.proname FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.prokind = 'f'
            AND pg_get_functiondef(p.oid) ~
              '(FROM|JOIN|UPDATE|INTO) (public\\.)?(outbound_deliveries|m365_decision_queue)([^a-z_]|$)'`,
      )).rows;
      expect(legacy).toEqual([]);
      const drain = (await db.query(
        `SELECT pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure) AS d`,
      )).rows[0].d as string;
      expect(drain).toContain('delivery_queue IS NULL');
    } finally {
      await db.end();
    }
  });
});
