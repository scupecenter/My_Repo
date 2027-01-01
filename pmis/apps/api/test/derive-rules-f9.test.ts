import type { NestExpressApplication } from '@nestjs/platform-express';

import type { Client as PgClient } from 'pg';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startApp, superDb } from './helpers';

import { G, GECOL, PROC, Team, approveAll, createRec, otherSite, recPath, regCell, team, withHolders } from './reg-helpers';

import { partyWithContract } from './p4b-helpers';

import { actor } from './wf-helpers';

/**
 * Migration 5072 (F8 + F9 + F12, deep review area 4): the derive framework stops guessing which order a grid-power record
 * belongs to (both gecol rules get link_field procurement_record_id), and the evident derive rules for all 36 links are
 * seeded -- 26 new rules on top of the 14 procurement rules. The auditor decides the ambiguous fields; see the PR body.
 * The advisory lock serialises against derive-rules.test.ts, which disables the rules mid-test.
 */

let app: NestExpressApplication;
let db: PgClient;
let proc: Team;

const REGION = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // derive_values() reads through app_region_read: without a region context on this connection it sees nothing (import-link-errors.test.ts)
  await db.query(`SELECT set_config('app.region_ids', '*', true)`);
  proc = await team(app, db, 'procurement', 'procurement', REGION);
});

beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });

afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });

afterAll(async () => { await db.end(); });

const rules = async () => (await db.query(`SELECT value FROM settings WHERE key = 'derive.rules'`)).rows[0].value as { version: number; rules: Array<{ key: string; source_register: string; target_register: string; link_field: string; site_fallback?: boolean; output: string; enabled: boolean }> };

/** set_config(..., true) lasts one transaction, so the region context and the read share one (outside a transaction it lasts one statement and derive_values sees no region-scoped record). */
const derive = async (id: string) => {
  await db.query('BEGIN');
  try {
    await db.query(`SELECT set_config('app.region_ids', '*', true)`);
    return (await db.query(`SELECT derive_values(ARRAY[$1]::uuid[]) AS j`, [id])).rows[0].j[id] as Record<string, unknown>;
  } finally { await db.query('ROLLBACK'); }
};

/**
 * Risks are global rows whose Matrix cells belong to other suites: insert the approved record directly (register-feeds.test.ts),
 * with an explicit risk_id -- the derive only reads a non-empty source field, and risk_id is caller-supplied, never generated.
 */
const mkRisk = async (riskId: string): Promise<string> => (await db.query(
  `INSERT INTO register_records (entity_id, register_key, is_global, state, is_current, version_no, data, approved_at)
   VALUES (gen_random_uuid(), 'risks', true, 'approved', true, 1, $1, now()) RETURNING entity_id`,
  [JSON.stringify({ risk_id: riskId, risk_statement: riskId })],
)).rows[0].entity_id as string;

describe('derive rules (F8/F9) and the change_control task link (F12)', () => {
  it('has 40 rules, version bumped once, and both gecol rules carry the link field', async () => {
    const s = await rules();
    expect(s.rules.length).toBe(40);
    const gecol = s.rules.filter((r) => r.target_register === 'gecol');
    expect(gecol.length).toBe(2);
    expect(gecol.every((r) => r.link_field === 'procurement_record_id')).toBe(true);
    expect(gecol.every((r) => r.site_fallback === true)).toBe(true);
    const risk = s.rules.find((r) => r.key === 'issues_risk_id');
    expect(risk?.source_register).toBe('risks');
    expect(risk?.output).toBe('risks_risk_id');
  });

  it('the change_control task link is declared', async () => {
    const rows = (await db.query(`SELECT * FROM register_table_links WHERE register_key = 'change_control' AND field_code = 'affected_task_code' AND source_key = 'task_definition'`)).rows;
    expect(rows.length).toBe(1);
  });

  it('an issue shows its linked risk id (read through the API, with no right on risks)', async () => {
    const r1 = await mkRisk('R-F9-1');
    const r2 = await mkRisk('R-F9-2');
    const riskId = (await db.query(`SELECT data ->> 'risk_id' AS v FROM register_records WHERE entity_id = $1 AND is_current`, [r1])).rows[0].v as string;
    const iss = await team(app, db, 'issues', 'issues', REGION);
    const issue = await createRec({ ...iss, site: proc.site }, { pending_issue: 'I-F9', issue_status: 'Open', risk_entity_id: r1 });
    const body = (await iss.entry.api.call('get', recPath('issues', issue.id))).body as Record<string, any>;
    expect(body.derived.risks_risk_id).toBe(riskId);
    expect(body.derived.risks_risk_id).not.toBe((await db.query(`SELECT data ->> 'risk_id' AS v FROM register_records WHERE entity_id = $1 AND is_current`, [r2])).rows[0].v);
  });

  it('a grid-power record derives from the order it names, not the latest order on the site', async () => {
    const both = await actor(app, db, { level: 'entry', grants: [...G('gecol', 'view', 'create', 'edit'), ...G('procurement', 'view')], regions: [REGION], modules: null });
    const gecolTeam = await team(app, db, 'gecol', 'gecol', REGION);
    // the matrix decides who may pick and check an order (invoice-links.test.ts): the picking user must hold the GECOL entry cell
    await regCell(db, 'gecol', REGION, 'entry', { user: [both.user.id] });
    const gecol = { ...gecolTeam, site: proc.site, entry: both };
    const o1 = await createRec({ ...proc, site: proc.site }, { ...PROC, pr_no: 'PR-F9A', po_wo_no: 'PO-F9A', po_wo_date: '2026-01-06' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
    const o2 = await createRec({ ...proc, site: proc.site }, { ...PROC, pr_no: 'PR-F9B', po_wo_no: 'PO-F9B', po_wo_date: '2026-01-07' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
    await approveAll({ ...proc, site: proc.site }, o1.id, o1.version);
    await approveAll({ ...proc, site: proc.site }, o2.id, o2.version);
    // several files share the region-6 GECOL cell: put our holder back and retry on 403, as p4c-procurement-hlc.test.ts does
    let rec!: Record<string, any>;
    for (let i = 0; i < 6; i++) {
      await withHolders(db, gecol, async () => ({ status: 0 }));
      try { rec = await createRec(gecol, { ...GECOL, procurement_record_id: o1.entity_id }); break; } catch (e) { if (i === 5 || !String(e).includes('not_eligible_holder')) throw e; }
    }
    expect((await derive(rec.id)).procurement_pr_no).toBe('PR-F9A'); // the named order, not the latest (PR-F9B)
  });

  it('a grid-power record with no named order falls back to the latest order on the site', async () => {
    const both = await actor(app, db, { level: 'entry', grants: [...G('gecol', 'view', 'create', 'edit'), ...G('procurement', 'view')], regions: [REGION], modules: null });
    const gecolTeam = await team(app, db, 'gecol', 'gecol', REGION);
    await regCell(db, 'gecol', REGION, 'entry', { user: [both.user.id] });
    // GECOL holds one record per site (018:121): the fallback order and record live on a second site, away from the first test's record
    const site2 = (await otherSite(db, proc)).site;
    const gecol = { ...gecolTeam, site: site2, entry: both };
    const o3 = await createRec({ ...proc, site: site2 }, { ...PROC, pr_no: 'PR-F9C', po_wo_no: 'PO-F9C', po_wo_date: '2026-01-08' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
    await approveAll({ ...proc, site: site2 }, o3.id, o3.version);
    let rec!: Record<string, any>;
    for (let i = 0; i < 6; i++) {
      await withHolders(db, gecol, async () => ({ status: 0 }));
      try { rec = await createRec(gecol, { ...GECOL, pr_no: 'GP-F9F' }); break; } catch (e) { if (i === 5 || !String(e).includes('not_eligible_holder')) throw e; }
    }
    expect((await derive(rec.id)).procurement_pr_no).toBe('PR-F9C'); // no link: the site fallback, the latest approved order
  });
});
