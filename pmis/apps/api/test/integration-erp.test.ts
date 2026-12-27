import { createHash } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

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
  'integration_record_refs', 'integration_field_provenance', 'automation_event_outbox', 'integration_deliveries', 'integration_edi_templates',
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
    // mask_mode: hash is saved through the door and read back in the links answer; an invalid mode is refused
    const linkHash = (await db.query(`SELECT admin_save_integration_link($1::uuid, $2::jsonb, 'Set hash masking', 1::int) AS j`, [linkId, JSON.stringify({ code: 'test-erp', label: 'Test ERP', mask_mode: 'hash' })])).rows[0].j as J;
    expect(linkHash.rev).toBe(2);
    const linksAfter = (await db.query(`SELECT integration_links_json() AS j`)).rows[0].j as J;
    expect((linksAfter.links as J[]).find((x) => x.id === linkId)).toMatchObject({ mask_mode: 'hash' });
    await fails(() => db.query(`SELECT admin_save_integration_link($1::uuid, $2::jsonb, 'bad mode', 2::int)`, [linkId, JSON.stringify({ code: 'test-erp', label: 'Test ERP', mask_mode: 'truncate' })]));
    const linkDrop = (await db.query(`SELECT admin_save_integration_link($1::uuid, $2::jsonb, 'Back to drop masking', 2::int) AS j`, [linkId, JSON.stringify({ code: 'test-erp', label: 'Test ERP', mask_mode: 'drop' })])).rows[0].j as J;
    expect(linkDrop.rev).toBe(3);
    await fails(() => db.query(`SELECT admin_save_integration_link($1::uuid, $2::jsonb, 'stale', 99::int)`, [linkId, JSON.stringify({ code: 'test-erp', label: 'X' })]));
    await fails(() => db.query(`SELECT admin_save_integration_link(NULL::uuid, $1::jsonb, 'bad code', NULL)`, [JSON.stringify({ code: 'BAD CODE!', label: 'X' })]));

    // the lookup only answers for an enabled, live link (a machine token stands for a live link):
    // enable it for the identity check, then put it back off / test mode
    await db.query(`UPDATE integration_links SET enabled = true, mode = 'live' WHERE id = $1::uuid`, [linkId]);
    // identities: hash only, lookup and revoke
    const idn = (await db.query(`SELECT admin_save_integration_identity(NULL::uuid, $1::uuid, 'bot one', '{}'::text[], now() + interval '10 days', '{}'::text[], '2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99', 'Add a test identity') AS j`, [linkId])).rows[0].j as J;
    expect(idn.id).toBeTruthy();
    const look = (await db.query(`SELECT integration_identity_lookup('2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99') AS j`)).rows[0].j as J;
    expect(look).toMatchObject({ link_id: linkId });
    await db.query(`SELECT admin_revoke_integration_identity($1::uuid, 'test revoke')`, [idn.id]);
    expect((await db.query(`SELECT integration_identity_lookup('2ef1ad06c1ae800b179cb0f21f25c8e98e17a7f7782d918d348008340804bc99') AS j`)).rows[0].j).toBeNull();
    await db.query(`UPDATE integration_links SET enabled = false, mode = 'test' WHERE id = $1::uuid`, [linkId]);

    // value maps: whole set, translate both directions
    await db.query(`SELECT admin_save_integration_value_maps($1::uuid, $2::jsonb, 'Set the maps', $3::int)`, [linkId,
      JSON.stringify([{ field_code: 'status', map_kind: 'value', from_value: 'OPEN', to_value: 'open' }]), linkDrop.rev]);
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'OPEN', true) AS v`, [linkId])).rows[0].v).toBe('open');
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'open', false) AS v`, [linkId])).rows[0].v).toBe('OPEN');
    expect((await db.query(`SELECT integration_value_map_translate($1::uuid, 'status', 'OTHER', true) AS v`, [linkId])).rows[0].v).toBe('OTHER');
    // the authoritative whole-set read (12318): rows plus the link row_version the save takes as If-Match
    const vmRead = (await db.query(`SELECT integration_value_maps_json($1::uuid) AS j`, [linkId])).rows[0].j as J;
    expect(vmRead.rows).toEqual([{ field_code: 'status', map_kind: 'value', from_value: 'OPEN', to_value: 'open', precision: null }]);
    expect(vmRead.version).toBe(linkDrop.rev + 1);
    await fails(() => db.query(`SELECT integration_value_maps_json(gen_random_uuid()) AS j`));

    // subscriptions: https and known events only
    await fails(() => db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'http://insecure.example/hook', NULL, '{register_record_changed}'::text[], true, 'x reason', NULL)`, [linkId]));
    await fails(() => db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 's', 'https://ok.example/hook', NULL, '{nonsense_kind}'::text[], true, 'x reason', NULL)`, [linkId]));
    const sub = (await db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 'hook', 'https://ok.example/hook', 'enc:test', '{register_record_changed}'::text[], true, 'Add the test subscription', NULL) AS j`, [linkId])).rows[0].j as J;
    expect(sub.id).toBeTruthy();

    // the outbox: nothing while the switch is off
    const reg = (await db.query(`SELECT d.register_key, f.code AS field FROM register_definitions d
        JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
       WHERE d.record_types = ARRAY[]::text[] ORDER BY d.site_scoped, d.register_key, f.sort_order, f.code LIMIT 1`)).rows[0] as { register_key: string; field: string };
    const ob0 = (await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'integration'`)).rows[0].n as number;
    await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb)`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-1' })]);
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'integration'`)).rows[0].n).toBe(ob0);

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
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text`, [draftId])).rows[0].n).toBe(1);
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
    await db.query(`SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, 'upsert', 'ref', false, 'Bind the test source', (SELECT rev FROM inbound_sources WHERE id = $1::uuid))`, [srcId, linkId]);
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
      await db.query(`SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, 'match', 'ref', false, 'Switch to match', (SELECT rev FROM inbound_sources WHERE id = $1::uuid))`, [srcId, linkId]);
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
    const obRow = (await db.query(`SELECT seq AS id FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text LIMIT 1`, [draftId])).rows[0];
    // the automation internals answer only their signed jobs (the 9485/4296 shape)
    await fails(() => db.query(`SELECT integration_outbound_fanout($1::bigint)`, [obRow.id]));
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    const fanned = (await db.query(`SELECT integration_outbound_fanout($1::bigint) AS n`, [obRow.id])).rows[0].n as number;
    await beginAs(db, adminId);
    expect(fanned).toBe(1);
    const del = (await db.query(`SELECT id, payload FROM integration_deliveries WHERE outbox_id = $1`, [obRow.id])).rows[0] as J;
    expect(del.payload.delivery_id).toBe(del.id);
    expect(del.payload.data[reg.field]).toBeUndefined();   // masked
    // hash mode: the masked value is replaced by its SHA-256 hex digest and the field stays present
    await db.query(`UPDATE integration_links SET mask_list = $2::jsonb, mask_mode = 'hash' WHERE id = $1::uuid`, [linkId, JSON.stringify([reg.field])]);
    const draftHash = (await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb) AS id`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-3' })])).rows[0].id as string;
    const obHash = (await db.query(`SELECT seq AS id FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text LIMIT 1`, [draftHash])).rows[0];
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    expect((await db.query(`SELECT integration_outbound_fanout($1::bigint) AS n`, [obHash.id])).rows[0].n).toBe(1);
    await beginAs(db, adminId);
    const delHash = (await db.query(`SELECT id, payload FROM integration_deliveries WHERE outbox_id = $1`, [obHash.id])).rows[0] as J;
    expect(delHash.payload.data[reg.field]).toBe(createHash('sha256').update('OB-3').digest('hex'));
    // the hash helper itself: a string hashes bare, other JSON hashes as its text
    expect((await db.query(`SELECT public.integration_mask_hash('"abc"'::jsonb) AS h`)).rows[0].h).toBe(createHash('sha256').update('abc').digest('hex'));
    expect((await db.query(`SELECT public.integration_mask_hash('42'::jsonb) AS h`)).rows[0].h).toBe(createHash('sha256').update('42').digest('hex'));
    // dotted path: the leaf hashes, siblings stay, a missing path stays missing
    await db.query(`UPDATE integration_links SET mask_list = '["meta.note", "meta.gone"]'::jsonb WHERE id = $1::uuid`, [linkId]);
    const draftDot = (await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb) AS id`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-4' })])).rows[0].id as string;
    await db.query(`UPDATE register_records SET data = data || '{"meta": {"note": "secret", "keep": "yes"}}'::jsonb WHERE id = $1::uuid`, [draftDot]);
    const obDot = (await db.query(`SELECT seq AS id FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text LIMIT 1`, [draftDot])).rows[0];
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    expect((await db.query(`SELECT integration_outbound_fanout($1::bigint) AS n`, [obDot.id])).rows[0].n).toBe(1);
    await beginAs(db, adminId);
    const delDot = (await db.query(`SELECT id, payload FROM integration_deliveries WHERE outbox_id = $1`, [obDot.id])).rows[0] as J;
    // the outbound value-map loop stringifies a nested object on its way out, so read it either way
    const metaDot = typeof delDot.payload.data.meta === 'string' ? JSON.parse(delDot.payload.data.meta as string) : delDot.payload.data.meta;
    expect(metaDot.note).toBe(createHash('sha256').update('secret').digest('hex'));
    expect(metaDot.keep).toBe('yes');
    expect(metaDot.gone).toBeUndefined();
    expect(delDot.payload.data[reg.field]).toBe('OB-4');
    // leave the link as the drop-mode sections found it
    await db.query(`UPDATE integration_links SET mask_list = $2::jsonb, mask_mode = 'drop' WHERE id = $1::uuid`, [linkId, JSON.stringify([reg.field])]);
    // per-destination masking: a subscription's masked_fields are masked in its payload only, in the link's mode
    const subMasked = (await db.query(`SELECT admin_save_integration_subscription(NULL::uuid, $1::uuid, 'masked hook', 'https://masked.example/hook', 'enc:test', '{register_record_changed}'::text[], true, 'Add the masked subscription', NULL, $2::text[]) AS j`, [linkId, [reg.field]])).rows[0].j as J;
    await db.query(`UPDATE integration_links SET mask_list = '[]'::jsonb, mask_mode = 'hash' WHERE id = $1::uuid`, [linkId]);
    const draftDest = (await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb) AS id`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-5' })])).rows[0].id as string;
    const obDest = (await db.query(`SELECT seq AS id FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text LIMIT 1`, [draftDest])).rows[0];
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    expect((await db.query(`SELECT integration_outbound_fanout($1::bigint) AS n`, [obDest.id])).rows[0].n).toBe(2);
    await beginAs(db, adminId);
    const delPlain = (await db.query(`SELECT payload FROM integration_deliveries WHERE outbox_id = $1 AND subscription_id = $2::uuid`, [obDest.id, sub.id])).rows[0] as J;
    expect(delPlain.payload.data[reg.field]).toBe('OB-5');
    const delMasked = (await db.query(`SELECT payload FROM integration_deliveries WHERE outbox_id = $1 AND subscription_id = $2::uuid`, [obDest.id, subMasked.id])).rows[0] as J;
    expect(delMasked.payload.data[reg.field]).toBe(createHash('sha256').update('OB-5').digest('hex'));
    await db.query(`UPDATE integration_links SET mask_list = $2::jsonb, mask_mode = 'drop' WHERE id = $1::uuid`, [linkId, JSON.stringify([reg.field])]);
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
    // Certified provider packs: exactly one row each, each with its own company identity field.
    const packs = await db.query(
      `SELECT code, spec -> 'company_identity' ->> 'field' AS company_field,
              spec -> 'company_identity' ->> 'mismatch' AS mismatch
         FROM integration_edi_templates
        WHERE code IN ('sap_s4hana', 'oracle_fusion', 'dynamics365_fno', 'odoo')
        ORDER BY code`);
    expect(packs.rows).toEqual([
      { code: 'dynamics365_fno', company_field: 'dataAreaId', mismatch: 'refuse_before_apply' },
      { code: 'odoo', company_field: 'company_id', mismatch: 'refuse_before_apply' },
      { code: 'oracle_fusion', company_field: 'BusinessUnitId', mismatch: 'refuse_before_apply' },
      { code: 'sap_s4hana', company_field: 'CompanyCode', mismatch: 'refuse_before_apply' },
    ]);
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


    // outbox reliability (9902, one queue 9999991): one pending row per effect, attempts counted, failure visible, dead-letter, requeue
    const obDraft = (await db.query(`SELECT fa_new_draft($1, NULL, NULL, NULL, $2::jsonb) AS id`, [reg.register_key, JSON.stringify({ [reg.field]: 'OB-DEDUP' })])).rows[0].id as string;
    const obRows1 = (await db.query(`SELECT seq AS id, subject ->> 'dedupe_key' AS dedupe_key, attempts FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text`, [obDraft])).rows as J[];
    expect(obRows1.length).toBe(1);
    expect(obRows1[0]!.dedupe_key).toMatch(/^record:[0-9a-f]{64}$/);
    // a no-op update of the same state enqueues nothing twice
    await db.query(`UPDATE register_records SET data = data WHERE id = $1::uuid`, [obDraft]);
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text`, [obDraft])).rows[0].n).toBe(1);
    // a real change is a new effect with a new key
    await db.query(`UPDATE register_records SET data = data || $2::jsonb WHERE id = $1::uuid`, [obDraft, JSON.stringify({ [reg.field]: 'OB-DEDUP-2' })]);
    const obRows2 = (await db.query(`SELECT seq AS id, subject ->> 'dedupe_key' AS dedupe_key FROM automation_event_outbox WHERE source = 'integration' AND subject ->> 'record_id' = $1::text ORDER BY seq`, [obDraft])).rows as J[];
    expect(obRows2.length).toBe(2);
    expect(obRows2[1]!.dedupe_key).not.toBe(obRows2[0]!.dedupe_key);
    // the enqueue door itself refuses a missing key and an unknown op, and a repeat returns the same row
    await fails(() => db.query(`SELECT integration_outbox_enqueue($1, $2::uuid, 'upsert', '{}'::jsonb, NULL)`, [reg.register_key, obDraft]));
    await fails(() => db.query(`SELECT integration_outbox_enqueue($1, $2::uuid, 'bogus', '{}'::jsonb, 'k1')`, [reg.register_key, obDraft]));
    const again = (await db.query(`SELECT integration_outbox_enqueue($1, $2::uuid, 'upsert', '{}'::jsonb, $3) AS id`, [reg.register_key, obDraft, obRows2[0]!.dedupe_key])).rows[0].id;
    expect(String(again)).toBe(String(obRows2[0]!.id));
    // failure path: claim counts the attempt, fail records the error and backs off, the cap parks it dead and visible
    const obId = obRows2[0]!.id;
    await db.query(`UPDATE automation_event_outbox SET available_at = now() WHERE seq = $1`, [obId]);
    await fails(() => db.query(`SELECT integration_outbox_fail($1::bigint, 'boom')`, [obId])); // not the signed fanout job
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    const claimed9902 = (await db.query(`SELECT id, attempts, dedupe_key FROM integration_outbox_claim(500)`)).rows as J[];
    const mine = claimed9902.find((r) => String(r.id) === String(obId));
    expect(mine).toBeTruthy();
    expect(mine!.attempts).toBe(1);
    expect(mine!.dedupe_key).toBe(obRows2[0]!.dedupe_key);
    expect((await db.query(`SELECT integration_outbox_fail($1::bigint, 'fanout boom') AS s`, [obId])).rows[0].s).toBe('retry');
    await beginAs(db, adminId);
    const afterFail = (await db.query(`SELECT attempts, last_error, dead_at, available_at > now() AS backed_off FROM automation_event_outbox WHERE seq = $1`, [obId])).rows[0] as J;
    expect(afterFail).toMatchObject({ attempts: 1, last_error: 'fanout boom', dead_at: null, backed_off: true });
    // at the cap the row parks dead, leaves the claim, and shows on the dead-letter read
    await db.query(`UPDATE automation_event_outbox SET attempts = 5, available_at = now() WHERE seq = $1`, [obId]);
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    await db.query(`SELECT id FROM integration_outbox_claim(500)`);
    expect((await db.query(`SELECT integration_outbox_fail($1::bigint, 'still boom') AS s`, [obId])).rows[0].s).toBe('dead');
    const claimAfterDead = (await db.query(`SELECT id FROM integration_outbox_claim(500)`)).rows as J[];
    expect(claimAfterDead.some((r) => String(r.id) === String(obId))).toBe(false);
    await beginAs(db, adminId);
    const dl = (await db.query(`SELECT integration_deadletter_json(NULL::uuid, 200::int) AS j`)).rows[0].j as J;
    const deadRow = (dl.outbox_dead as J[]).find((r) => String(r.id) === String(obId));
    expect(deadRow).toMatchObject({ attempts: 6, last_error: 'still boom', dedupe_key: obRows2[0]!.dedupe_key });
    // requeue needs a reason and a dead row; then the decision is due again with attempts reset, audited
    await fails(() => db.query(`SELECT admin_integration_outbox_requeue($1::bigint, '')`, [obId]));
    await fails(() => db.query(`SELECT admin_integration_outbox_requeue($1::bigint, 'retry it')`, [obRows2[1]!.id]));
    const rqOb = (await db.query(`SELECT admin_integration_outbox_requeue($1::bigint, 'retry after fix') AS j`, [obId])).rows[0].j as J;
    expect(rqOb).toMatchObject({ status: 'queued', dedupe_key: obRows2[0]!.dedupe_key });
    expect((await db.query(`SELECT attempts, dead_at, last_error FROM automation_event_outbox WHERE seq = $1`, [obId])).rows[0])
      .toMatchObject({ attempts: 0, dead_at: null, last_error: null });
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'integration_outbox_requeued' AND entity_id = $1`, [String(obId)])).rows[0].n).toBe(1);
    // success path: claim then done once; a repeated done counts nothing and resurrects nothing
    await beginAs(db, adminId, { jobName: 'integration_fanout' });
    await db.query(`SELECT id FROM integration_outbox_claim(500)`);
    expect((await db.query(`SELECT integration_outbox_done($1::bigint[]) AS n`, [[obId]])).rows[0].n).toBe(1);
    expect((await db.query(`SELECT integration_outbox_done($1::bigint[]) AS n`, [[obId]])).rows[0].n).toBe(0);
    await beginAs(db, adminId);
    // the same effect after processing is a new row, never suppressed by history
    const reEnq = (await db.query(`SELECT integration_outbox_enqueue($1, $2::uuid, 'upsert', '{}'::jsonb, $3) AS id`, [reg.register_key, obDraft, obRows2[0]!.dedupe_key])).rows[0].id;
    expect(String(reEnq)).not.toBe(String(obId));

    await db.query('ROLLBACK');
  }, 120_000);
});
