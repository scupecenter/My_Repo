import { randomBytes, createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 999733 (O&M 3/8): Batch Handover. Independent per-item decisions
 * (reject 1 of 5), triggers PAC/HOTO/FAC/LEGACY, frozen dossiers with hashes,
 * PAC starts DLP + operational only, FAC needs O&M sign-off + zero critical
 * CW/TE snags then transfers contract + releases retention, spare lines inside
 * the batch, idempotent Outbox, readiness/Go-No-Go/hypercare. */
const REGION = 7;
const PREFIX = `bh${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
});
afterAll(async () => { await db.end(); await app.close(); });

async function inTx(fn: () => Promise<void>) {
  await db.query('BEGIN');
  try {
    await beginAs(db, admin.user.id);
    await db.query(
      `UPDATE settings SET value = value || '{"enabled":true,"dlp_months":12,"hypercare_days":30,"readiness_threshold":80}'::jsonb
        WHERE key = 'om.batch_handover'`);
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

async function door<T>(sql: string, params: unknown[] = []): Promise<T> {
  const r = await db.query(sql, params);
  return r.rows[0].r as T;
}

interface Item {
  id: string; item_kind: string; site_id: string | null; decision: string | null;
  retention_status: string; contract_transferred_at: string | null;
  operational_transferred_at: string | null; spare_transferred_at: string | null;
  dlp_entity_id: string | null; hypercare_start: string | null; hypercare_end: string | null;
  readiness: { score: number; go_no_go: string; critical_cw: number; critical_te: number };
  dossier: { dossier_hash: string } | null; created?: boolean;
}
interface Batch {
  id: string; status: string; go_no_go: string;
  counts: { total: number; decided: number; pending: number; accepted: number; rejected: number };
  items: Item[];
}

async function makeBatch(trigger: string, suffix: string): Promise<Batch> {
  return door<Batch>('SELECT handover_batch_create($1::jsonb) AS r', [JSON.stringify({
    code: `${PREFIX}-${suffix}`, title: `Batch ${suffix}`, trigger_kind: trigger, region_id: REGION,
  })]);
}

async function addItems(batchId: string, items: Record<string, unknown>[]): Promise<Item[]> {
  const r = await door<{ items: Item[] }>(
    'SELECT handover_batch_add_items($1::uuid, $2::jsonb) AS r',
    [batchId, JSON.stringify(items)]);
  return r.items;
}

async function decide(itemId: string, decision: string, reason?: string,
  signoff?: { name: string; date: string }): Promise<Item> {
  return door<Item>('SELECT handover_item_decide($1::uuid, $2::text, $3::text, $4::jsonb) AS r',
    [itemId, decision, reason ?? null, JSON.stringify(signoff ?? {})]);
}

async function freeze(itemId: string): Promise<Item> {
  const hash = createHash('sha256').update(`dossier-${itemId}`).digest('hex');
  return door<Item>('SELECT handover_dossier_freeze($1::uuid, $2::jsonb, $3::jsonb) AS r', [
    itemId,
    JSON.stringify([{ kind: 'as_built', ref: `AB-${itemId.slice(0, 8)}` }]),
    JSON.stringify([{ ref: 'pac-certificate.pdf', sha256: hash }]),
  ]);
}

async function expectFail(fn: () => Promise<unknown>) {
  await db.query('SAVEPOINT bh_expect_fail');
  try {
    await fn();
  } catch {
    await db.query('ROLLBACK TO SAVEPOINT bh_expect_fail');
    await db.query('RELEASE SAVEPOINT bh_expect_fail');
    return;
  }
  await db.query('RELEASE SAVEPOINT bh_expect_fail');
  throw new Error('expected the door to refuse');
}

async function addSnag(siteId: string, scope: 'CW' | 'TE', severity: string) {
  const t = await db.query('SELECT id FROM snag_types ORDER BY code LIMIT 1');
  await db.query(
    `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, severity, status, raised_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)`,
    [siteId, REGION, t.rows[0].id, scope, `${scope} ${severity} snag`, severity, admin.user.id]);
}

describe('batch handover (999733)', () => {
  it('rejects 1 of 5 independently; PAC starts DLP and moves operational only', async () => {
    await inTx(async () => {
      const batch = await makeBatch('PAC', 'pac5');
      const sites = [];
      for (let i = 0; i < 5; i++) {
        sites.push(await makeSite(db, REGION, { prefix: `${PREFIX}P${i}`.toUpperCase() }));
      }
      const contract = await db.query(
        `INSERT INTO pmo_contracts (contract_ref, title_en, state, created_by)
         VALUES ($1, 'PAC contract', 'active', $2) RETURNING id`,
        [`${PREFIX}-C1`, admin.user.id]);
      const items = await addItems(batch.id, sites.map((s, i) => ({
        item_kind: 'site', site_id: s.id,
        ...(i === 0 ? { contract_id: contract.rows[0].id, retention_hold_amount: 5000 } : {}),
      })));
      expect(items.length).toBe(5);
      // A spare line rides inside the same batch.
      const spare = await addItems(batch.id, [{
        item_kind: 'spare', spare_ref: `${PREFIX}-SPARE-1`, quantity: 2, site_id: sites[0]!.id,
      }]);
      expect(spare[0]!.item_kind).toBe('spare');

      for (const it of items) await freeze(it.id);
      const rejected = await decide(items[4]!.id, 'REJECT', 'Access road not complete');
      expect(rejected.decision).toBe('REJECT');
      for (const it of items.slice(0, 4)) {
        const done = await decide(it.id, 'ACCEPT');
        expect(done.decision).toBe('ACCEPT');
        expect(done.operational_transferred_at).not.toBeNull();
        expect(done.dlp_entity_id).not.toBeNull();
        expect(done.hypercare_start).not.toBeNull();
        expect(done.hypercare_end).not.toBeNull();
        // PAC is operational only: contract and retention do not move.
        expect(done.contract_transferred_at).toBeNull();
      }
      expect((await decide(items[0]!.id, 'ACCEPT')).retention_status).toBe('held');
      const spareDone = await decide(spare[0]!.id, 'ACCEPT');
      expect(spareDone.spare_transferred_at).not.toBeNull();
      expect(spareDone.dlp_entity_id).toBeNull();

      const after = await door<Batch>('SELECT handover_batch_get($1::uuid) AS r', [batch.id]);
      expect(after.counts).toMatchObject({ total: 6, decided: 6, accepted: 5, rejected: 1 });
      expect(after.status).toBe('decided');

      // DLP counter exists once per accepted site, start_basis PAC.
      const dlp = await db.query(
        `SELECT count(*)::int AS n FROM register_records
          WHERE register_key = 'warranty_dlp' AND is_current
            AND data ->> 'handover_batch_id' = $1 AND data ->> 'start_basis' = 'PAC'`,
        [batch.id]);
      expect(dlp.rows[0].n).toBe(4);
      const site = await db.query(
        'SELECT operational_status FROM sites WHERE id = $1', [sites[0]!.id]);
      expect(site.rows[0].operational_status).toBe('operational');
      const rejectedSite = await db.query(
        'SELECT operational_status FROM sites WHERE id = $1', [sites[4]!.id]);
      expect(rejectedSite.rows[0].operational_status).toBe('not_operational');

      // Outbox: one idempotent row per decision; replaying a decision adds none.
      const before = await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox
          WHERE source = 'batch_handover' AND subject ->> 'batch_id' = $1`, [batch.id]);
      await decide(items[0]!.id, 'ACCEPT');
      await decide(items[4]!.id, 'REJECT', 'Access road not complete');
      const afterOut = await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox
          WHERE source = 'batch_handover' AND subject ->> 'batch_id' = $1`, [batch.id]);
      expect(afterOut.rows[0].n).toBe(before.rows[0].n);
      expect(before.rows[0].n).toBeGreaterThanOrEqual(6);
    });
  });

  it('FAC needs O&M sign-off and zero critical CW/TE, then transfers contract and releases retention', async () => {
    await inTx(async () => {
      const batch = await makeBatch('FAC', 'fac1');
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}F`.toUpperCase() });
      const contract = await db.query(
        `INSERT INTO pmo_contracts (contract_ref, title_en, state, created_by)
         VALUES ($1, 'FAC contract', 'active', $2) RETURNING id`,
        [`${PREFIX}-C2`, admin.user.id]);
      const [item] = await addItems(batch.id, [{
        item_kind: 'site', site_id: site.id, contract_id: contract.rows[0].id,
        retention_hold_amount: 7500, retention_currency: 'LYD',
      }]);
      await freeze(item!.id);
      await addSnag(site.id, 'CW', 'Critical');
      await addSnag(site.id, 'TE', 'Critical');
      await addSnag(site.id, 'TE', 'Minor');

      const readiness = await door<{ go_no_go: string; items: { readiness: Item['readiness'] }[] }>(
        'SELECT handover_batch_readiness($1::uuid) AS r', [batch.id]);
      expect(readiness.go_no_go).toBe('NO_GO');
      expect(readiness.items[0]!.readiness.critical_cw).toBe(1);
      expect(readiness.items[0]!.readiness.critical_te).toBe(1);

      await expectFail(() => decide(item!.id, 'ACCEPT', undefined,
        { name: 'O&M Manager', date: '2026-12-26' }));
      // Close the criticals; the minor TE snag remains for ACCEPT_WITH_SNAGS.
      await db.query(
        `UPDATE snags SET status = 'closed', closed_at = now()
          WHERE site_id = $1 AND upper(severity) = 'CRITICAL'`, [site.id]);
      await expectFail(() => decide(item!.id, 'ACCEPT_WITH_SNAGS', 'Minor TE snag carried')); // no O&M sign-off yet
      const done = await decide(item!.id, 'ACCEPT_WITH_SNAGS', 'Minor TE snag carried',
        { name: 'O&M Manager', date: '2026-12-26' });
      expect(done.decision).toBe('ACCEPT_WITH_SNAGS');
      expect(done.contract_transferred_at).not.toBeNull();
      expect(done.retention_status).toBe('released');
      const c = await db.query(
        'SELECT om_transferred_at FROM pmo_contracts WHERE id = $1', [contract.rows[0].id]);
      expect(c.rows[0].om_transferred_at).not.toBeNull();
      const ev = await db.query(
        `SELECT count(*)::int AS n FROM pmo_contract_events
          WHERE contract_id = $1 AND event_type = 'handover_transferred'`,
        [contract.rows[0].id]);
      expect(ev.rows[0].n).toBe(1);
    });
  });

  it('dossier is frozen with hashes and immutable; HOTO/LEGACY need it before accept', async () => {
    await inTx(async () => {
      for (const trigger of ['HOTO', 'LEGACY'] as const) {
        const batch = await makeBatch(trigger, trigger.toLowerCase());
        const site = await makeSite(db, REGION,
          { prefix: `${PREFIX}${trigger[0]}`.toUpperCase() });
        const [item] = await addItems(batch.id, [{ item_kind: 'site', site_id: site.id }]);
        await expectFail(() => decide(item!.id, 'ACCEPT'));
        const frozen = await freeze(item!.id);
        expect(frozen.dossier?.dossier_hash).toMatch(/^[0-9a-f]{64}$/);
        const again = await freeze(item!.id);
        expect(again.created).toBe(false);
        await expectFail(() => db.query(
          `UPDATE handover_dossiers SET links = '[]'::jsonb WHERE batch_item_id = $1`,
          [item!.id]));
        const done = trigger === 'LEGACY'
          ? await decide(item!.id, 'ACCEPT', undefined, { name: 'O&M Manager', date: '2026-12-26' })
          : await decide(item!.id, 'ACCEPT');
        expect(done.operational_transferred_at).not.toBeNull();
        expect(done.dlp_entity_id).toBeNull();
      }
    });
  });

  it('CW and TE decide independently per site (partial handover)', async () => {
    await inTx(async () => {
      const batch = await makeBatch('FAC', 'partial');
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
      const items = await addItems(batch.id, [
        { item_kind: 'site', site_id: site.id, discipline: 'CW' },
        { item_kind: 'site', site_id: site.id, discipline: 'TE' },
      ]);
      expect(items.length).toBe(2);
      for (const it of items) await freeze(it.id);
      await addSnag(site.id, 'TE', 'Critical');
      const cw = items.find((i) => (i as unknown as { discipline: string }).discipline === 'CW')!;
      const te = items.find((i) => (i as unknown as { discipline: string }).discipline === 'TE')!;
      const cwDone = await decide(cw.id, 'ACCEPT', undefined,
        { name: 'O&M Manager', date: '2026-12-26' });
      expect(cwDone.decision).toBe('ACCEPT');
      await expectFail(() => decide(te.id, 'ACCEPT', undefined,
        { name: 'O&M Manager', date: '2026-12-26' }));
      const teDone = await decide(te.id, 'REJECT', 'TE critical snag open');
      expect(teDone.decision).toBe('REJECT');
    });
  });

  it('negative: reason is mandatory for REJECT and ACCEPT_WITH_SNAGS', async () => {
    await inTx(async () => {
      const batch = await makeBatch('PAC', 'neg');
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}N`.toUpperCase() });
      const [item] = await addItems(batch.id, [{ item_kind: 'site', site_id: site.id }]);
      await expectFail(() => decide(item!.id, 'REJECT'));
      await expectFail(() => decide(item!.id, 'ACCEPT_WITH_SNAGS', 'x'));
    });
  });
});

describe('union negative: reject 1 of 5 keeps it and its spare in Delivery (999722+999733+999742)', () => {
  it('four sites and their spares transfer; the rejected fifth and its spare do not', async () => {
    await inTx(async () => {
      const batch = await makeBatch('PAC', 'union5');
      const sites = [];
      for (let i = 0; i < 5; i++) {
        sites.push(await makeSite(db, REGION, { prefix: `${PREFIX}U${i}`.toUpperCase() }));
      }
      const items = await addItems(batch.id, sites.map((st) => ({ item_kind: 'site', site_id: st.id })));
      const spares = await addItems(batch.id, sites.map((st, i) => ({
        item_kind: 'spare', spare_ref: `${PREFIX}-USP-${i}`, quantity: 1, site_id: st.id,
      })));
      for (const it of items) await freeze(it.id);
      await decide(items[4]!.id, 'REJECT', 'Union negative: site not ready');
      await decide(spares[4]!.id, 'REJECT', 'Union negative: spare stays with Delivery');
      for (let i = 0; i < 4; i++) {
        await decide(items[i]!.id, 'ACCEPT');
        await decide(spares[i]!.id, 'ACCEPT');
      }
      const rows = await db.query(
        `SELECT item_kind, decision, operational_custody, contract_custody,
                spare_transferred_at, operational_transferred_at
           FROM handover_batch_items WHERE batch_id = $1 ORDER BY item_kind, created_at`, [batch.id]);
      const rejected = rows.rows.filter((r: { decision: string }) => r.decision === 'REJECT');
      expect(rejected).toHaveLength(2);
      for (const r of rejected) {
        expect(r.operational_custody).toBe('DELIVERY');
        expect(r.contract_custody).toBe('DELIVERY');
        expect(r.spare_transferred_at).toBeNull();
        expect(r.operational_transferred_at).toBeNull();
      }
      const custody = await db.query(
        'SELECT count(*)::int AS n FROM custody_transfers WHERE batch_id = $1', [batch.id]);
      expect(custody.rows[0].n).toBe(4);
      const rejectedCustody = await db.query(
        'SELECT count(*)::int AS n FROM custody_transfers WHERE site_id = $1', [sites[4]!.id]);
      expect(rejectedCustody.rows[0].n).toBe(0);
    });
  });
});
