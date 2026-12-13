import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * ERP linkage, the Integration backend (migrations 9569-9580). Every door runs in a rolled-back transaction: the global settings,
 * link CRUD with If-Match, value maps, record refs and provenance, the outbox trigger (off by default, byte-identical while off),
 * ingest match/upsert with conflict queueing, conflict resolve (apply through the record's own doors), outbound fanout with masking
 * and the retry policy, reconciliation, rollback, EDI templates, subscriptions, journal, health, and the data-reset coverage.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

const NEW_TABLES = ['integration_links', 'integration_identities', 'integration_value_maps', 'integration_conflicts', 'integration_runs',
  'integration_record_refs', 'integration_field_provenance', 'integration_outbox', 'integration_deliveries', 'integration_edi_templates',
  'integration_attachments', 'integration_subscriptions'];

describe('ERP linkage, the Integration backend (9569-9580)', () => {
  it('doors, tables and flows', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp = /./) => {
      await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
    };

    // every new table is row-locked with no policy, granted to the definer, revoked from PUBLIC, and in the reset plan
    const rls = (await db.query(`SELECT count(*)::int AS n FROM pg_tables t JOIN pg_class c ON c.relname = t.tablename
      WHERE t.schemaname = 'public' AND t.tablename = ANY($1::text[]) AND c.relrowsecurity`, [NEW_TABLES])).rows[0].n;
    expect(rls).toBe(NEW_TABLES.length);
    const plan = (await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`)).rows[0].d as string;
    for (const t of NEW_TABLES) expect(plan, `reset plan lists ${t}`).toContain(`'${t}'`);

    // global settings: a validated whole save with a reason
    const g0 = (await db.query(`SELECT integrations_global_json() AS j`)).rows[0].j as J;
    expect(g0).toBeTruthy();
    const gv = (g0.version ?? 1) as number;
    await fails(() => db.query(`SELECT admin_save_integrations_global('{"outbox": {"retention_days": 0}}'::jsonb, 'test', $1::int)`, [gv]));
    const gval = { ...g0, outbox: { enabled: false, retention_days: 30 } };
    const g1 = (await db.query(`SELECT admin_save_integrations_global($1::jsonb, 'Set the test defaults', $2::int) AS j`, [JSON.stringify(gval), gv])).rows[0].j as J;
    expect(g1).toBeTruthy();

    // a link: off, test mode; If-Match enforced on save
    const link = (await db.query(`SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'Add the test link', NULL) AS j`,
      [JSON.stringify({ code: 'test-erp', label: 'Test ERP', channel: 'rest', registers: [] })])).rows[0].j as J;
    const linkId = link.id as string;
    expect(link.rev).toBe(1);
    await fails(() => db.query(`SELECT admin_save_integration_link($1::uuid, $2::jsonb, 'stale', 99::int)`, [linkId, JSON.stringify({ code: 'test-erp', label: 'X' })]));
    await fails(() => db.query(`SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'bad code', NULL)`, [JSON.stringify({ code: 'BAD CODE!', label: 'X' })]));

    // identities: hash only, lookup and revoke
    // the lookup only answers for an enabled, live link (a machine token stands for a live link):
    // enable it for the identity check, then put it back off / test mode
    await db.query(`UPDATE integration_links SET enabled = true, mode = 'live' WHERE id = $1::uuid`, [linkId]);
    const idn = (await db.query(`SELECT admin_save_integration_identity(NULL::uuid, $1::uuid, 'bot one', '{}'::text[], now() + interval '10 days', '{}'::text[], '2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99', 'Add a test identity') AS j`, [linkId])).rows[0].j as J;
    expect(idn.id).toBeTruthy();
    const look = (await db.query(`SELECT integration_identity_lookup('2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99') AS j`)).rows[0].j as J;
    expect(look).toMatchObject({ link_id: linkId });
    await db.query(`SELECT admin_revoke_integration_identity($1::uuid, 'test revoke')`, [idn.id]);
    expect((await db.query(`SELECT integration_identity_lookup('2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99') AS j`)).rows[0].j).toBeNull();
    await db.query(`UPDATE integration_links SET enabled = false, mode = 'test' WHERE id = $1::uuid`, [linkId]);

    // value maps: whole set, translate both directions
    await db.query(`SELECT admin_save_integration_value_maps($1::uuid, $2::jsonb, 'Set the maps', 1::int)`, [linkId,
      JSON.stringify([{ field_code: 'status', map_kind: 'value', from_value: 'OPEN', to_value: 'open' }])]);
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'OPEN', true) AS v`, [linkId])).rows[0].v).toBe('open');
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'open', false) AS v`, [linkId])).rows[0].v).toBe('OPEN');
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'OTHER', true) AS v`, [linkId])).rows[0].v).toBe('OTHER');

    // subscriptions: https and known events only
    await fails(() => db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'http://insecure.example/hook', NULL, '{register_record_changed}'::text[], true, 'x reason', NULL)`, [linkId]));
    await fails(() => db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'https://ok.example/hook', NULL, '{nonsense_kind}'::text[], true, 'x reason', NULL)`, [linkId]));
    const sub = (await db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 'hook', 'https://ok.example/hook', 'enc:test', '{register_record_changed}'::text[], true, 'Add the test subscription', NULL) AS j`, [linkId])).rows[0].j as J;
    expect(sub.id).toBeTruthy();

    // the outbox: nothing while the switch is off
    const reg = (await db.query(`SELECT d.register_key, f.code AS field FROM register_definitions d
        JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
       WHERE d.record_types = ARRAY[]::text[] ORDER BY d.site_scoped, d.register_key, f.sort_order, f.code LIMIT 1`)).rows[0] as { register_key: string; field: string };
    const ob0 = (await db.query(`SELECT count(*)::int AS n FROM integration_outbox`)).rows[0].n as number;
    await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb)`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-1' })]);
    expect((await db.query(`SELECT count(*)::int AS n FROM integration_outbox`)).rows[0].n).toBe(ob0);

    // switch on: a record write lands in the queue, the feeds read it, the purge respects retention
    // the feed gate (9572, the 1701 shape): the switch off refuses; an owner list without the caller refuses; a named owner reads
    await fails(() => db.query(`SELECT integration_delta_feed($1, 0::bigint, 10::int)`, [reg.register_key]));
    const gvalOn = { ...gval, outbox: { enabled: true, retention_days: 30 }, feeds: { enabled: true, owner_ids: [] } };
    const gSaved = (await db.query(`SELECT admin_save_integrations_global($1::jsonb, 'Enable the outbox for the test', $2::int) AS j`,
      [JSON.stringify(gvalOn), (g1.version as number) ?? gv + 1])).rows[0].j as J;
    expect(gSaved.outbox).toMatchObject({ enabled: true });
    await fails(() => db.query(`SELECT integration_delta_feed($1, 0::bigint, 10::int)`, [reg.register_key]));
    await db.query(`SELECT admin_save_integrations_global($1::jsonb, 'Name the test owner of the feeds', $2::int)`,
      [JSON.stringify({ ...gSaved, feeds: { enabled: true, owner_ids: [adminId] } }), gSaved.version as number]);
    const draftId = (await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb) AS id`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-2' })])).rows[0].id as string;
    expect((await db.query(`SELECT count(*)::int AS n FROM integration_outbox WHERE record_id = $1`, [draftId])).rows[0].n).toBe(1);
    const feed = (await db.query(`SELECT integration_delta_feed($1, 0::bigint, 10::int) AS j`, [reg.register_key])).rows[0].j as J;
    expect((feed.rows as J[]).some((x) => x.record_id === draftId)).toBe(true);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_feed_read'`)).rows[0].n).toBeGreaterThan(0);
    // the outbox drain doors run only as their signed jobs: claim/done as integration_fanout, purge as integration_tick
    await fails(() => db.query(`SELECT * FROM integration_outbox_claim(5)`));
    await fails(() => db.query(`SELECT integration_outbox_purge()`));
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    const claimedOb = (await db.query(`SELECT id FROM integration_outbox_claim(50)`)).rows as { id: string }[];
    await db.query(`SELECT integration_outbox_done($1::bigint[])`, [claimedOb.map((r) => r.id)]);
    await beginAs(db, adminId, { jobName: 'integration_tick' });
    await db.query(`SELECT integration_outbox_purge()`);
    await beginAs(db, adminId);

    // record refs and provenance
    await db.query(`SELECT integration_record_ref_put($1::uuid, $2, $3::uuid, 'EXT-1')`, [draftId, reg.register_key, linkId]);
    expect((await db.query(`SELECT integration_record_ref_find($1::uuid, $2, 'EXT-1') AS id`, [linkId, reg.register_key])).rows[0].id).toBe(draftId);
    await db.query(`SELECT integration_provenance_write($1::uuid, $2, 'inbound:test', NULL)`, [draftId, reg.field]);
    const prov = (await db.query(`SELECT integration_provenance_json($1::uuid) AS j`, [draftId])).rows[0].j as J;
    expect((prov.fields as J[])[0]).toMatchObject({ field_code: reg.field, source: 'inbound:test' });

    // ingest match/upsert: upsert creates and stamps; a differing repeat queues a conflict; an identical one is a no-op; match misses refuse
    await db.query(`UPDATE integration_links SET enabled = true, mode = 'live', registers = $2::jsonb, provenance_enabled = true WHERE id = $1::uuid`, [linkId, JSON.stringify([reg.register_key])]);
    const srcId = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    await db.query(`INSERT INTO inbound_sources (id, code, label, register_key, field_map, enabled, dry_run)
      VALUES ($1::uuid, 'erp-upsert', 'ERP upsert', $2, $3::jsonb, true, false)`, [srcId, reg.register_key, JSON.stringify([{ from: 'v', to: reg.field }])]);
    await db.query(`SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, 'upsert', 'ref', false, 'Bind the test source')`, [srcId, linkId]);
    const ingest = async (body: J) => {
      const req = (await db.query(`INSERT INTO inbound_requests (source_id, status, payload) VALUES ($1::uuid, 'accepted', $2::jsonb) RETURNING id`, [srcId, JSON.stringify(body)])).rows[0].id as string;
      await db.query(`SELECT inbound_ingest($1::uuid)`, [req]);
      return (await db.query(`SELECT status, reason, record_id FROM inbound_requests WHERE id = $1::uuid`, [req])).rows[0] as J;
    };
    const first = await ingest({ ref: 'PO-1', v: 'one' });
    expect(first.status).toBe('accepted');
    const rec1 = first.record_id as string;
    expect(rec1).toBeTruthy();
    expect((await db.query(`SELECT integration_record_ref_find($1::uuid, $2, 'PO-1') AS id`, [linkId, reg.register_key])).rows[0].id).toBe(rec1);
    const same = await ingest({ ref: 'PO-1', v: 'one' });
    expect(same.reason).toBe('already_current');
    // the draft is not approved, so the ref resolves to no approved version yet: approve is out of scope here; match on an unknown ref refuses
    const miss = await (async () => {
      await db.query(`SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, 'match', 'ref', false, 'Switch to match')`, [srcId, linkId]);
      return ingest({ ref: 'PO-UNKNOWN', v: 'x' });
    })();
    expect(miss.status).toBe('rejected');
    expect(miss.reason).toBe('no_match');

    // conflicts: add and resolve (system_wins closes; a missing record refuses)
    const cid = (await db.query(`SELECT integration_conflict_add($1::uuid, $2, $3::uuid, $4, '"ext"'::jsonb, '"sys"'::jsonb, 'inbound', NULL) AS id`,
      [linkId, reg.register_key, rec1, reg.field])).rows[0].id as string;
    const resolved = (await db.query(`SELECT admin_resolve_integration_conflict($1::uuid, 'system_wins', 'Keep the system value') AS j`, [cid])).rows[0].j as J;
    expect(resolved.resolution).toBe('system_wins');
    await fails(() => db.query(`SELECT admin_resolve_integration_conflict($1::uuid, 'erp_wins', 'again')`, [cid]));

    // outbound: fanout needs a live enabled link covering the register; the envelope carries the delivery id and masks
    await db.query(`UPDATE integration_links SET mask_list = $2::jsonb WHERE id = $1::uuid`, [linkId, JSON.stringify([reg.field])]);
    const obRow = (await db.query(`SELECT id FROM integration_outbox WHERE record_id = $1 LIMIT 1`, [draftId])).rows[0];
    // the automation internals answer only their signed jobs (the 9485/4296 shape)
    await fails(() => db.query(`SELECT integration_outbound_fanout($1::bigint)`, [obRow.id]));
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    const fanned = (await db.query(`SELECT integration_outbound_fanout($1::bigint) AS n`, [obRow.id])).rows[0].n as number;
    await beginAs(db, adminId);
    expect(fanned).toBe(1);
    const del = (await db.query(`SELECT id, payload FROM integration_deliveries WHERE outbox_id = $1`, [obRow.id])).rows[0] as J;
    expect(del.payload.delivery_id).toBe(del.id);
    expect(del.payload.data[reg.field]).toBeUndefined();   // masked
    // mark: retries until the policy cap, then dead; the admin requeue puts it back
    await db.query(`UPDATE integration_links SET retry = '{"max_attempts": 1, "backoff": "fixed", "base_seconds": 60, "jitter": false}'::jsonb WHERE id = $1::uuid`, [linkId]);
    await db.query(`UPDATE integration_deliveries SET attempts = 1 WHERE id = $1::uuid`, [del.id]);
    await fails(() => db.query(`SELECT integration_outbound_mark($1::uuid, false, 500, 'boom')`, [del.id]));
    await beginAs(db, adminId, { jobName: 'integration_send' });
    await db.query(`SELECT integration_outbound_mark($1::uuid, false, 500, 'boom')`, [del.id]);
    await beginAs(db, adminId);
    expect((await db.query(`SELECT status FROM integration_deliveries WHERE id = $1::uuid`, [del.id])).rows[0].status).toBe('dead');
    await db.query(`SELECT admin_integration_requeue($1::uuid, 'test requeue')`, [del.id]);
    const rq = (await db.query(`SELECT status, requeues FROM integration_deliveries WHERE id = $1::uuid`, [del.id])).rows[0] as J;
    expect(rq).toMatchObject({ status: 'queued', requeues: 1 });

    // reconciliation: the snapshot compare
    const recon = (await db.query(`SELECT integration_reconcile($1::uuid, $2, $3::jsonb, NULL) AS j`, [linkId, reg.register_key,
      JSON.stringify([{ ref: 'EXT-1', fields: { [reg.field]: 'different' } }, { ref: 'EXT-ONLY-ERP' }])])).rows[0].j as J;
    expect(recon.missing_here).toContain('EXT-ONLY-ERP');
    expect((recon.missing_there as string[]).includes('EXT-1')).toBe(false);
    expect(recon.mismatches).toBe(1);
    const reconConflict = (await db.query(`SELECT count(*)::int AS n FROM integration_conflicts WHERE link_id = $1::uuid AND source = 'reconciliation'`, [linkId])).rows[0].n;
    expect(reconConflict).toBe(1);

    // runs and rollback: queue, claim, and a rollback cancels the pending work of the batch
    const run = (await db.query(`SELECT admin_integration_run_now($1::uuid, 'push', 'test run') AS j`, [linkId])).rows[0].j as J;
    await fails(() => db.query(`SELECT id::text FROM integration_run_claim(5)`));
    await beginAs(db, adminId, { jobName: 'integration_tick' });
    const claimed = (await db.query(`SELECT id::text FROM integration_run_claim(5)`)).rows;
    await beginAs(db, adminId);
    expect(claimed.some((x) => x.id === run.id)).toBe(true);
    const rb = (await db.query(`SELECT admin_integration_rollback($1::uuid, 'test rollback') AS j`, [run.id])).rows[0].j as J;
    expect(rb.status).toBe('rolled_back');
    await fails(() => db.query(`SELECT admin_integration_rollback($1::uuid, 'again')`, [run.id]));

    // EDI templates: the seed exists; archive is refused while a live link names it
    const tpl = (await db.query(`SELECT id FROM integration_edi_templates WHERE code = 'generic_rest_json'`)).rows[0];
    expect(tpl).toBeTruthy();
    await db.query(`UPDATE integration_links SET edi_template = 'generic_rest_json' WHERE id = $1::uuid`, [linkId]);
    await fails(() => db.query(`SELECT admin_archive_integration_edi_template($1::uuid, true, 'in use')`, [tpl.id]));

    // journal and health answer with their shapes
    const jn = (await db.query(`SELECT integration_journal_json($1::uuid, 50::int) AS j`, [linkId])).rows[0].j as J;
    expect(Array.isArray(jn.entries)).toBe(true);
    const hl = (await db.query(`SELECT integration_link_health_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(hl).toMatchObject({ link_id: linkId, code: 'test-erp' });

    // the tick-internal doors answer only the signed integration_tick job
    await fails(() => db.query(`SELECT integration_schedule_due()`));
    await fails(() => db.query(`SELECT integration_dlq_requeue_due()`));

    // the scheduler tick is a no-op while the global scheduler switch is off
    const tick = (await db.query(`SELECT integration_tick() AS j`)).rows[0].j as J;
    expect(tick.enabled).toBe(false);

    await db.query('ROLLBACK');
  }, 120_000);
});

describe('ERP linkage PR-B part 1 (9780): the routes the screens call', () => {
  it('ownership, list doors, pause/silence/policies, discard, masked_fields, one conflict enum', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp = /./) => {
      await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
    };

    // the new table is row-locked and forced, with no policy, and in the reset plan
    const forced = (await db.query(`SELECT c.relrowsecurity AND c.relforcerowsecurity AS ok FROM pg_class c WHERE c.relname = 'integration_field_ownership'`)).rows[0].ok;
    expect(forced).toBe(true);
    const plan = (await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`)).rows[0].d as string;
    expect(plan).toContain(`'integration_field_ownership'`);

    const link = (await db.query(`SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'Add the PR-B link', NULL) AS j`,
      [JSON.stringify({ code: 'prb-erp', label: 'PR-B ERP', channel: 'rest', registers: [] })])).rows[0].j as J;
    const linkId = link.id as string;

    // 9917: identities list (metadata only, filter by link)
    const idn = (await db.query(`SELECT admin_save_integration_identity(NULL::uuid, $1::uuid, 'bot b', '{}'::text[], now() + interval '10 days', '{}'::text[], '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'Add a test identity') AS j`, [linkId])).rows[0].j as J;
    const ids = (await db.query(`SELECT integration_identities_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(ids.items).toHaveLength(1);
    expect(ids.items[0]).toMatchObject({ id: idn.id, label: 'bot b' });
    expect(ids.items[0].token_hash).toBeUndefined();

    // 9918: reconciliation rows, keyset-paged (empty without a recon run; a recon conflict shows up)
    await db.query(`INSERT INTO integration_conflicts (link_id, register_key, field_code, incoming, current, source)
      VALUES ($1, 'items', 'qty', '5'::jsonb, '3'::jsonb, 'reconciliation')`, [linkId]);
    const rec = (await db.query(`SELECT integration_reconciliation_json($1::uuid, NULL, 200::int) AS j`, [linkId])).rows[0].j as J;
    expect(rec.items).toHaveLength(1);
    expect(rec.items[0]).toMatchObject({ register_key: 'items', field_code: 'qty' });
    expect(rec.next_cursor).toBeNull();
    // same-timestamp boundary: the composite cursor never skips a row that shares the timestamp of the page end
    const ts0 = '2026-12-10T08:00:00Z';
    await db.query(`INSERT INTO integration_conflicts (link_id, register_key, field_code, incoming, current, source, created_at)
      VALUES ($1, 'items', 'price', '9'::jsonb, '7'::jsonb, 'reconciliation', $2::timestamptz),
             ($1, 'items', 'cost', '4'::jsonb, '2'::jsonb, 'reconciliation', $2::timestamptz)`, [linkId, ts0]);
    const page1 = (await db.query(`SELECT integration_reconciliation_json($1::uuid, $2, 1::int) AS j`, [linkId, `${ts0}|` + 'ffffffff-ffff-ffff-ffff-ffffffffffff'])).rows[0].j as J;
    expect(page1.items).toHaveLength(1);
    expect(page1.next_cursor).toBeTruthy();
    const page2 = (await db.query(`SELECT integration_reconciliation_json($1::uuid, $2, 1::int) AS j`, [linkId, page1.next_cursor])).rows[0].j as J;
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);
    expect(page2.next_cursor).toBeNull();

    // 9919: the graph answers nodes and edges
    const g = (await db.query(`SELECT integration_graph_json() AS j`)).rows[0].j as J;
    expect(g).toHaveProperty('nodes');
    expect(g).toHaveProperty('edges');

    // 9920/9921: ownership get/put, validation, audit, upsert
    await fails(() => db.query(`SELECT admin_save_integration_ownership('items', 'qty', 'nobody', true, 'x reason')`));
    await fails(() => db.query(`SELECT admin_save_integration_ownership('items', 'qty', 'erp', true, 'x')`));
    await db.query(`SELECT admin_save_integration_ownership('items', 'qty', 'erp', true, 'Set the test owner')`);
    await db.query(`SELECT admin_save_integration_ownership('items', 'qty', 'shared', false, 'Change the test owner')`);
    const own = (await db.query(`SELECT integration_ownership_json('items') AS j`)).rows[0].j as J;
    expect(own.items).toHaveLength(1);
    expect(own.items[0]).toMatchObject({ register: 'items', field: 'qty', owner: 'shared', owner_warn_on_edit: false, row_version: 2 });
    const audit = (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_ownership_saved'`)).rows[0].n;
    expect(audit).toBeGreaterThanOrEqual(2);

    // 9922: discard closes a dead delivery without another attempt
    const del = (await db.query(`INSERT INTO integration_deliveries (link_id, op, payload, status)
      VALUES ($1, 'create', '{}'::jsonb, 'dead') RETURNING id`, [linkId])).rows[0];
    await fails(() => db.query(`SELECT admin_integration_discard($1::uuid, 'no reason')`, [linkId]), /./);
    const disc = (await db.query(`SELECT admin_integration_discard($1::uuid, 'Discard the test delivery') AS j`, [del.id])).rows[0].j as J;
    expect(disc.status).toBe('discarded');
    await fails(() => db.query(`SELECT admin_integration_requeue($1::uuid, 'too late')`, [del.id]));

    // 9924/9925: pause flips enabled off; silence needs a future until
    const paused = (await db.query(`SELECT admin_pause_integration_link($1::uuid, 'Pause for the test') AS j`, [linkId])).rows[0].j as J;
    expect(paused.enabled).toBe(false);
    await fails(() => db.query(`SELECT admin_silence_integration_link($1::uuid, now() - interval '1 hour', 'past')`, [linkId]));
    const sil = (await db.query(`SELECT admin_silence_integration_link($1::uuid, now() + interval '2 hours', 'Silence for the test') AS j`, [linkId])).rows[0].j as J;
    expect(sil.silenced_until).toBeTruthy();

    // 9926: policies get/put with If-Match; 9928: erp_wins is a policy now
    const pol0 = (await db.query(`SELECT integration_link_policies_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(pol0.conflict_policy).toBe('queue');
    await fails(() => db.query(`SELECT admin_save_integration_link_policies($1::uuid, '{"conflict_policy": "erp_wins"}'::jsonb, 'stale', 99::int)`, [linkId]));
    const pol1 = (await db.query(`SELECT admin_save_integration_link_policies($1::uuid, '{"conflict_policy": "erp_wins"}'::jsonb, 'Set erp_wins', $2::int) AS j`, [linkId, pol0.version])).rows[0].j as J;
    expect(pol1.row_version).toBe(pol0.version + 1);
    const pol2 = (await db.query(`SELECT integration_link_policies_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(pol2.conflict_policy).toBe('erp_wins');
    await fails(() => db.query(`SELECT admin_save_integration_link_policies($1::uuid, '{"conflict_policy": "bogus"}'::jsonb, 'bad', $2::int)`, [linkId, pol2.version]));

    // 9927: masked_fields ride the subscription save and the list answer
    const sub = (await db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 'hook b', 'https://ok.example/b', 'enc:test', '{register_record_changed}'::text[], true, 'Add the masked subscription', NULL, '{salary,iban}'::text[]) AS j`, [linkId])).rows[0].j as J;
    const subs = (await db.query(`SELECT integration_subscriptions_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(subs.subscriptions[0]).toMatchObject({ id: sub.id, masked_fields: ['salary', 'iban'] });

    // role-level: the app role (pmis_app, which sham_app inherits) executes every service-called door; PUBLIC executes none
    const doors = ['integration_identities_json(uuid)', 'integration_reconciliation_json(uuid,text,integer)',
      'integration_graph_json()', 'integration_ownership_json(text)', 'admin_save_integration_ownership(text,text,text,boolean,text)',
      'admin_integration_discard(uuid,text)', 'admin_pause_integration_link(uuid,text)', 'admin_silence_integration_link(uuid,timestamp with time zone,text)',
      'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
      'admin_save_integration_subscription(uuid,uuid,text,text,text,text[],boolean,text,integer,text[])', 'integration_subscriptions_json(uuid)'];
    for (const d of doors) {
      expect((await db.query(`SELECT has_function_privilege('pmis_app', $1::regprocedure, 'EXECUTE') AS ok`, [`public.${d}`])).rows[0].ok, `pmis_app executes ${d}`).toBe(true);
      expect((await db.query(`SELECT has_function_privilege('PUBLIC', $1::regprocedure, 'EXECUTE') AS ok`, [`public.${d}`])).rows[0].ok, `PUBLIC denied ${d}`).toBe(false);
    }

    await db.query('ROLLBACK');
  });
});


describe('ERP linkage role-level (9780 doors through the real app role)', () => {
  let appDb: PgClient;
  let linkId: string;
  let deadId: string;

  // the signed context is transaction-local (068: set_config(..., true) under a txid-bound MAC), so every actor case runs inside
  // an explicit transaction; each expected error is isolated with a savepoint so one aborted statement cannot invalidate it
  const denied = async (sql: string, params: unknown[] = []) => {
    await appDb.query('SAVEPOINT sp');
    try {
      await appDb.query(sql, params);
      throw new Error(`expected 42501 for: ${sql.slice(0, 60)}`);
    } catch (e) {
      expect((e as { code?: string }).code, `SQLSTATE for: ${sql.slice(0, 60)}`).toBe('42501');
    } finally {
      await appDb.query('ROLLBACK TO SAVEPOINT sp');
    }
  };
  // proves the context holds the intended actor, so a missing actor cannot masquerade as a passing denial
  const expectActor = async (id: string | null) => {
    expect((await appDb.query(`SELECT app_actor() AS id`)).rows[0].id as string | null).toBe(id);
  };

  beforeAll(async () => {
    appDb = new PgClient({ connectionString: process.env.TEST_DATABASE_URL as string });
    await appDb.connect();
    // fixtures are created through the doors by the admin on the app-role connection itself, then committed so both clients see them
    await appDb.query('BEGIN');
    await beginAs(appDb, adminId);
    await expectActor(adminId);
    const l = (await appDb.query(`SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'Add the role-test link', NULL) AS j`,
      [JSON.stringify({ code: 'role-erp', label: 'Role ERP', channel: 'rest', registers: [] })])).rows[0].j as J;
    linkId = l.id as string;
    await appDb.query('COMMIT');
    deadId = (await db.query(`INSERT INTO integration_deliveries (link_id, op, payload, status) VALUES ($1, 'create', '{}'::jsonb, 'dead') RETURNING id`, [linkId])).rows[0].id as string;
  });
  afterAll(async () => {
    await appDb.end();
    await db.query(`DELETE FROM integration_field_ownership WHERE register_key = 'role_items'`);
    await db.query(`DELETE FROM integration_deliveries WHERE id = $1`, [deadId]);
    await db.query(`DELETE FROM integration_links WHERE id = $1`, [linkId]);
  });

  it('denied as the app role: a plain user gets SQLSTATE 42501 from every one of the 12 doors', async () => {
    const plain = await makeUser(db);
    await appDb.query('BEGIN');
    await beginAs(appDb, plain.id);
    await expectActor(plain.id);
    await denied(`SELECT integration_identities_json(NULL)`);
    await denied(`SELECT integration_reconciliation_json(NULL, NULL, NULL)`);
    await denied(`SELECT integration_graph_json()`);
    await denied(`SELECT integration_ownership_json(NULL)`);
    await denied(`SELECT admin_save_integration_ownership('role_items', 'qty', 'erp', true, 'x reason')`);
    await denied(`SELECT admin_integration_discard($1, 'x reason')`, [deadId]);
    await denied(`SELECT admin_pause_integration_link($1, 'x reason')`, [linkId]);
    await denied(`SELECT admin_silence_integration_link($1, now() + interval '1 hour', 'x reason')`, [linkId]);
    await denied(`SELECT integration_link_policies_json($1)`, [linkId]);
    await denied(`SELECT admin_save_integration_link_policies($1, '{}'::jsonb, 'x reason', 1::int)`, [linkId]);
    await denied(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'https://ok.example/h', NULL, '{register_record_changed}'::text[], true, 'x reason', NULL, NULL)`, [linkId]);
    await denied(`SELECT integration_subscriptions_json($1)`, [linkId]);
    await appDb.query('ROLLBACK');
  });

  it('missing actor as the app role: every one of the 12 doors fails closed with SQLSTATE 42501', async () => {
    await appDb.query('BEGIN');
    await beginAs(appDb, null);
    await expectActor(null);
    await denied(`SELECT integration_identities_json(NULL)`);
    await denied(`SELECT integration_reconciliation_json(NULL, NULL, NULL)`);
    await denied(`SELECT integration_graph_json()`);
    await denied(`SELECT integration_ownership_json(NULL)`);
    await denied(`SELECT admin_save_integration_ownership('role_items', 'qty', 'erp', true, 'x reason')`);
    await denied(`SELECT admin_integration_discard($1, 'x reason')`, [deadId]);
    await denied(`SELECT admin_pause_integration_link($1, 'x reason')`, [linkId]);
    await denied(`SELECT admin_silence_integration_link($1, now() + interval '1 hour', 'x reason')`, [linkId]);
    await denied(`SELECT integration_link_policies_json($1)`, [linkId]);
    await denied(`SELECT admin_save_integration_link_policies($1, '{}'::jsonb, 'x reason', 1::int)`, [linkId]);
    await denied(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'https://ok.example/h', NULL, '{register_record_changed}'::text[], true, 'x reason', NULL, NULL)`, [linkId]);
    await denied(`SELECT integration_subscriptions_json($1)`, [linkId]);
    await appDb.query('ROLLBACK');
  });

  it('allowed as the app role: the admin calls succeed and the discard writes its audit row with the delivery id', async () => {
    await appDb.query('BEGIN');
    await beginAs(appDb, adminId);
    await expectActor(adminId);
    const own = (await appDb.query(`SELECT admin_save_integration_ownership('role_items', 'qty', 'erp', true, 'Set by the app role') AS j`)).rows[0].j as J;
    expect(own.owner).toBe('erp');
    const disc = (await appDb.query(`SELECT admin_integration_discard($1::uuid, 'Discard by the app role') AS j`, [deadId])).rows[0].j as J;
    expect(disc.status).toBe('discarded');
    // the audit row becomes visible to other clients only after the writing transaction commits
    await appDb.query('COMMIT');
    const audit = (await db.query(`SELECT action, entity_type, entity_id FROM audit_log WHERE entity_id = $1 AND action = 'integration_delivery_discarded'`, [deadId])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity_type: 'integration_delivery', entity_id: deadId });
  });
});
