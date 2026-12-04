import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { newSite } from './calc-helpers';
import { actor, makeTask, plainAdmin } from './wf-helpers';

/** Migration 1131: G-2, the Acceptance Tests & Commissioning register. */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { test_no: "AT-001", test_type: "RF", test_date: "2026-01-10", result: "Pass" };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'acceptance_tests', 'acceptance_tests', 5);
});
afterAll(async () => {
  await db.end();
});

describe('acceptance_tests register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'acceptance_tests');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['test_no', 'test_type', 'test_date', 'sector']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-ACCEPTANCE-TESTS' AND register_key = 'acceptance_tests'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'acceptance_tests' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'acceptance_tests'`);
    expect(part.rowCount).toBe(1);
  });

  it('runs entry to approval', async () => {
    const rec = await createRec(t, OK);
    expect(rec.state).toBe('entry');
    expect((await approveAll(t, rec.id, rec.version)).state).toBe('approved');
  });

  it('refuses a caller without the module grant', async () => {
    const a = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', recPath('acceptance_tests'))).status).toBe(403);
  });
  it('migration 1422: acc_refresh_site is the only new grant, and it refuses a call with no signed-in actor', async () => {
    const g = await db.query(`SELECT has_function_privilege('pmis_app', 'acc_refresh_site(uuid)', 'EXECUTE') AS wrapper,
      has_function_privilege('pmis_app', 'calc_refresh_site(uuid)', 'EXECUTE') AS core,
      has_function_privilege('public', 'acc_refresh_site(uuid)', 'EXECUTE') AS pub`);
    expect(g.rows[0]).toEqual({ wrapper: true, core: false, pub: false });
    await expect(db.query(`SELECT acc_refresh_site('00000000-0000-0000-0000-000000000000'::uuid)`)).rejects.toThrow(/no signed-in actor/);
  });

  it('migration 1421: gate_eval holds a named gate until an approved Pass exists; off by default; released by an approved Pass', async () => {
    const admin = await plainAdmin(app, db);
    const bare = await newSite(db);
    // gate_eval answers 'pending' before it reaches any condition while the milestone before the gate (MS2 for G3) has no approved date: give the site one
    await makeTask(db, bare, 'MS2', 'approved', { actualDate: '2026-03-02' });
    const held = async (siteId: string): Promise<boolean> => {
      const r = (await db.query(`SELECT reasons FROM gate_eval($1, 'G3')`, [siteId])).rows[0].reasons as { kind: string; ref_code: string | null }[];
      return r.some((x) => x.kind === 'condition_not_met' && x.ref_code === 'acceptance_tests');
    };
    const saveAcc = async (acc: Record<string, unknown>, reason: string) => {
      const cur = await admin.api.call('get', '/settings/ui-features');
      const res = await admin.api.call('put', '/settings/ui-features', { sections: { acceptance: acc }, reason }, { 'If-Match': cur.headers.etag as string });
      expect(res.status).toBe(200);
    };
    const OFF = { fail_opens_snag: false, snag_type_id: '', snag_severity: '', snag_scope: 'TE', gate_requires_pass: false, gate_codes: [], pass_rate_in_report: false, pass_rate_amber: 90, pass_rate_red: 75 };
    try {
      expect(await held(bare.id)).toBe(false);                             // off by default: nothing changes
      await saveAcc({ ...OFF, gate_requires_pass: true, gate_codes: ['G3'] }, 'Hold G3 until an acceptance test passes');
      expect(await held(bare.id)).toBe(true);                              // no approved Pass: the gate is held
      const rec = await createRec(t, { ...OK, test_no: 'AT-GATE' });
      await approveAll(t, rec.id, rec.version);
      expect(await held(t.site.id)).toBe(false);                           // an approved Pass releases it
      await saveAcc({ ...OFF, gate_requires_pass: true, gate_codes: ['G9'] }, 'A gate that is not named is not held');
      expect(await held(bare.id)).toBe(false);
    } finally {
      await saveAcc(OFF, 'Back to the default');
    }
  });

  it('the follow-up reads of a saved test (snag, site refresh) see a record only to a person who may read its region', async () => {
    const rec = await createRec(t, { ...OK, test_no: 'AT-REGION' });
    const inRegion = await actor(app, db, { grants: G('acceptance_tests', 'view'), regions: [5], modules: null });
    const elsewhere = await actor(app, db, { grants: G('acceptance_tests', 'view'), regions: [6], modules: null });
    // the exact reads of acceptanceFollowUps and acceptanceRefresh (registers.service.ts)
    const read = async (userId: string): Promise<number> => {
      await db.query('BEGIN');
      try {
        await beginAs(db, userId);
        const r = await db.query(`SELECT site_id::text AS site_id FROM register_records WHERE id = $1::uuid AND register_key = 'acceptance_tests' AND app_region_read(is_global, region_id)`, [rec.id]);
        return r.rowCount ?? 0;
      } finally {
        await db.query('ROLLBACK');
      }
    };
    expect(await read(inRegion.user.id)).toBe(1);
    expect(await read(elsewhere.user.id)).toBe(0);
  });
});
