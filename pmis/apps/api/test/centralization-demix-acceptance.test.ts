import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migration 999711, centralization items 66-68.
 * 66: de-mixed registers name one source; duplicated fields are deprecated/hidden
 *     with their values kept; benefits/lessons/EHS/PPE have an optional site link.
 * 67: Field mode keys default to [] and are validated server-side (existence,
 *     enabled, offline capability incl. list_code/user/file required fields).
 * 68: automated acceptance over EVERY enabled definition and EVERY record type:
 *     PMO perspective reads authorized projects only; project A cannot see
 *     project B in list, count, search or direct read; global types stay
 *     module-authorized only; one Outbox event per change, no echo.
 */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
const R = 7;
let seq = 0;
const uniq = (): string => `${process.pid}${Date.now().toString(36)}${(seq++).toString(36)}`;

beforeAll(async () => {
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
}, 600_000);
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

interface Def {
  register_key: string; module_key: string; site_scoped: boolean;
  record_types: string[]; site_optional_types: string[]; rules: Record<string, unknown> | null;
}

async function definitions(): Promise<Def[]> {
  const r = await db.query(
    `SELECT register_key, module_key, site_scoped, record_types, site_optional_types, rules
       FROM register_definitions WHERE is_active AND enabled ORDER BY register_key`);
  return r.rows as Def[];
}

async function scopedActor(modules: string[], projects: string[]): Promise<Actor> {
  const grants = modules.flatMap((m) => G(m, 'view'));
  const a = await actor(app, db, { level: 'view', grants, regions: [R], modules: null });
  for (const p of projects) {
    await db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [p, a.user.id]);
  }
  const asg = await db.query('SELECT id FROM user_role_assignments WHERE user_id = $1', [a.user.id]);
  for (const row of asg.rows) {
    // projects first: assignment_scope_check refuses enforcing scope with none
    for (const p of projects) {
      await db.query('INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [row.id, p]);
    }
    await db.query('UPDATE user_role_assignments SET project_scope_enforced = true WHERE id = $1', [row.id]);
  }
  return a;
}


async function seedRecord(key: string, rt: string | null, site: string | null, marker: string): Promise<{ id: string; entity_id: string }> {
  // Setup only: replica role bypasses per-register entry guards and the change
  // trigger, so each seeded row starts with no event and no side effects.
  await db.query('BEGIN');
  try {
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    const r = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, false, 'entry', $6::jsonb) RETURNING id, entity_id`,
      [key, rt, site, site ? R : null, site === null, JSON.stringify({ demix_marker: marker, rfd_date: '2026-01-01', request_kind: 'letter' })]);
    await db.query('COMMIT');
    return r.rows[0] as { id: string; entity_id: string };
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

describe('centralization de-mix shape (999711, item 66)', () => {
  it('record types, deprecated duplicates and single sources are declared; values are kept', async () => {
    const types = async (key: string) =>
      (await db.query('SELECT record_types, site_optional_types, rules FROM register_definitions WHERE register_key = $1', [key])).rows[0];
    expect((await types('tools_equipment')).record_types).toEqual(['asset', 'custody', 'calibration', 'generator']);
    expect((await types('incidents')).record_types).toEqual(['safety', 'security']);
    expect((await types('incidents')).rules.owner_by_type).toEqual({ safety: 'safety_owner', security: 'security_owner' });
    for (const key of ['benefits_realization', 'benefit_reviews', 'lessons_learned', 'ehs_certificates', 'ppe_issues']) {
      expect((await types(key)).rules.site_link, key).toBe('optional');
    }
    for (const key of ['contractors', 'permits_hse', 'permit_to_work', 'benefits_realization', 'tools_equipment',
      'incidents', 'corrective_work_orders', 'optical_fiber', 'procurement_optical_fiber', 'daily_plan', 'site_daily_reports',
      'tenders', 'contract_boq', 'procurement', 'quality', 'acceptance_tests', 'warranty_dlp']) {
      expect((await types(key)).rules.single_source, key).toBeTruthy();
    }
    const dep = await db.query(
      `SELECT register_key, code, deprecated_by, applies_to_types FROM register_fields
        WHERE (register_key, code) IN (('benefits_realization','realized_value'), ('permits_hse','jsa_tra'),
          ('corrective_work_orders','paid_amount'), ('contractors','contract_ref'), ('tools_equipment','gen_kva'),
          ('incidents','security_owner'))`);
    const by = new Map(dep.rows.map((r: any) => [`${r.register_key}.${r.code}`, r]));
    expect(by.get('benefits_realization.realized_value').deprecated_by).toBe('benefit_reviews');
    expect(by.get('permits_hse.jsa_tra').deprecated_by).toBe('permit_to_work');
    expect(by.get('corrective_work_orders.paid_amount').deprecated_by).toBe('invoices');
    expect(by.get('contractors.contract_ref').applies_to_types).toEqual(['contract']);
    expect(by.get('tools_equipment.gen_kva').applies_to_types).toEqual(['generator']);
    expect(by.get('incidents.security_owner').applies_to_types).toEqual(['security']);
    // no field was deleted by the de-mix
    const gone = await db.query(
      `SELECT count(*)::int AS n FROM register_fields WHERE register_key = 'benefits_realization'
        AND code IN ('realized_value', 'last_review_date', 'next_review_date')`);
    expect(gone.rows[0].n).toBe(3);
  });
});

describe('Field mode server validation (999711, item 67)', () => {
  it('keys default to []; unknown, disabled, matrix-only and offline-incapable keys are refused', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/ui-features');
    const before = cur.body.sections.field_registers ?? { keys: [] };
    try {
      const ok = await putUiFeatures(admin, { sections: { field_registers: { keys: [] } }, reason: 'Field mode off by default' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.sections.field_registers).toEqual({ keys: [] });

      for (const [keys, why] of [
        [['no_such_register'], 'does not exist'],
        [['daily_plan'], 'not allowed'],
        [['procurement_optical_fiber'], 'not enabled'],
        [['benefits_realization'], 'user'], // required business_owner (user) cannot be filled offline
        [['permit_to_work'], 'user'], // required requested_by/approver (user)
        [['lessons_learned', 'lessons_learned'], 'once'],
        [['Bad Key'], 'lower case'],
      ] as [string[], string][]) {
        const res = await putUiFeatures(admin, { sections: { field_registers: { keys } }, reason: 'Field mode validation' });
        expect(res.status, `${keys}: ${JSON.stringify(res.body)}`).toBe(422);
        expect(JSON.stringify(res.body), keys.join(',')).toContain(why);
        expect(JSON.stringify(res.body)).toContain('/sections/field_registers/keys');
      }

      // a register whose required fields are simple/list_code-with-values is accepted
      const good = await putUiFeatures(admin, { sections: { field_registers: { keys: ['lessons_learned'] } }, reason: 'Open lessons offline' });
      expect(good.status, JSON.stringify(good.body)).toBe(200);
      expect(good.body.sections.field_registers).toEqual({ keys: ['lessons_learned'] });
    } finally {
      await putUiFeatures(admin, { sections: { field_registers: before }, reason: 'Restore field registers' });
    }
  });
});

describe('automated acceptance: every definition/record_type (999711, item 68)', () => {
  it('PMO authorized only; A/B isolation in list, count, search and direct read', async () => {
    const defs = await definitions();
    expect(defs.length).toBeGreaterThan(20);
    const modules = [...new Set(defs.map((d) => d.module_key))];
    const suffix = uniq().toUpperCase();
    const mkProject = async (code: string) =>
      (await db.query('INSERT INTO projects (code, name_en) VALUES ($1, $1) RETURNING id', [`${code}-${suffix}`])).rows[0].id as string;
    const projA = await mkProject('DEMIX-A');
    const projB = await mkProject('DEMIX-B');
    const sA = await makeSite(db, R, { prefix: 'DEMIXA' });
    const sB = await makeSite(db, R, { prefix: 'DEMIXB' });
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projA, sA.id]);
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projB, sB.id]);

    const aOnly = await scopedActor(modules, [projA]);
    const pmo = await scopedActor(modules, [projA, projB]);
    const nobody = await actor(app, db, { level: 'view', grants: [], regions: [R], modules: null });


    let checked = 0;
    for (const d of defs) {
      const types: (string | null)[] = d.record_types.length ? d.record_types : [null];
      for (const rt of types) {
        const global = !d.site_scoped || (rt !== null && d.site_optional_types.includes(rt));
        const markerB = `DEMIXB-${suffix}-${d.register_key}-${rt ?? 'none'}`;
        const idB = (await seedRecord(d.register_key, rt, global ? null : sB.id, markerB)).id;
        const q = `q=${encodeURIComponent(markerB)}&limit=5`;
        const label = `${d.register_key}/${rt ?? '-'}`;

        // list + count + search in one read, PMO perspective and plain
        for (const suffixPath of [`?${q}&perspective=pmo`, `?${q}`]) {
          const listA = await aOnly.api.call('get', `/registers/${d.register_key}/records${suffixPath}`);
          expect(listA.status, label).toBe(200);
          const idsA = (listA.body.items as { id: string }[]).map((i) => i.id);
          const listP = await pmo.api.call('get', `/registers/${d.register_key}/records${suffixPath}`);
          expect(listP.status, label).toBe(200);
          const idsP = (listP.body.items as { id: string }[]).map((i) => i.id);
          if (global) {
            // global master: module-authorized readers see it, whoever they are
            expect(idsA, label).toContain(idB);
            expect(listA.body.counts.filtered, label).toBeGreaterThanOrEqual(1);
          } else {
            expect(idsA, label).not.toContain(idB);
            expect(listA.body.counts.filtered, label).toBe(0);
          }
          expect(idsP, label).toContain(idB);
          expect(listP.body.counts.filtered, label).toBeGreaterThanOrEqual(1);
        }
        // direct read
        const directA = await aOnly.api.call('get', `/registers/${d.register_key}/records/${idB}?perspective=pmo`);
        expect(directA.status, label).toBe(global ? 200 : 404);
        expect((await pmo.api.call('get', `/registers/${d.register_key}/records/${idB}?perspective=pmo`)).status, label).toBe(200);
        // no module grant: the register itself is not authorized
        const directN = await nobody.api.call('get', `/registers/${d.register_key}/records/${idB}?perspective=pmo`);
        expect([403, 404], label).toContain(directN.status);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(defs.length);
  }, 600_000);

  it('one Outbox event per change, none on a no-op, none on echo', async () => {
    const admin = await plainAdmin(app, db);
    const defs = await definitions();
    const suffix = uniq().toUpperCase();
    const site = await makeSite(db, R, { prefix: 'DEMIXEV' });
    // enable the unified intake for this test, restore after
    // same lock as automation-flows: the orchestration switch is global and
    // that suite asserts it is OFF; never toggle it under their feet.
    await db.query('SELECT pg_advisory_lock(7704297)');
    const prev = (await db.query(`SELECT value FROM settings WHERE key = 'automation.orchestration'`)).rows[0]?.value;
    await db.query(
      `UPDATE settings SET value = value || '{"enabled": true, "event_intake": true, "outbox": true}'::jsonb
        WHERE key = 'automation.orchestration'`);
    try {
      // the admin must be an entry holder of every row whose record is edited
      await db.query(
        `INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
         SELECT c.id, 'user'::"AssigneeKind", $1 FROM matrix_cells c
          WHERE c.level = 1 AND (c.region_id IS NULL OR c.region_id = $2)
         ON CONFLICT DO NOTHING`, [admin.user.id, R]);
      for (const d of defs) {
        const types: (string | null)[] = d.record_types.length ? d.record_types : [null];
        for (const rt of types) {
          const global = !d.site_scoped || (rt !== null && d.site_optional_types.includes(rt));
          const marker = `DEMIXEV-${suffix}-${d.register_key}-${rt ?? 'none'}`;
          const id = await seedRecord(d.register_key, rt, global ? null : site.id, marker);
          const events = async () => (await db.query(
            `SELECT event, count(*)::int AS n FROM automation_event_outbox
              WHERE source = 'register' AND subject ->> 'record_id' = $1 GROUP BY event`, [id.entity_id])).rows as { event: string; n: number }[];
          const label = `${d.register_key}/${rt ?? '-'}`;

          await db.query('BEGIN');
          try {
            await beginAs(db, admin.user.id, {});
            await db.query(
              `UPDATE register_records SET data = data || '{"demix_step": 1}'::jsonb, version = version + 1 WHERE id = $1`, [id.id]);
            await db.query('COMMIT');
          } catch (e) { await db.query('ROLLBACK'); throw e; }
          expect(await events(), label).toEqual([{ event: 'updated', n: 1 }]);

          // no-op update: no second event
          await db.query('BEGIN');
          try {
            await beginAs(db, admin.user.id, {});
            await db.query(`UPDATE register_records SET version = version WHERE id = $1`, [id.id]);
            await db.query('COMMIT');
          } catch (e) { await db.query('ROLLBACK'); throw e; }
          expect(await events(), label).toEqual([{ event: 'updated', n: 1 }]);

          // echo: a change made while the automation drain guard is set emits nothing
          await db.query('BEGIN');
          try {
            await beginAs(db, admin.user.id, {});
            await db.query(`SELECT set_config('app.automation_emit', '1', true)`);
            await db.query(
              `UPDATE register_records SET data = data || '{"demix_step": 2}'::jsonb, version = version + 1 WHERE id = $1`, [id.id]);
            await db.query('COMMIT');
          } catch (e) { await db.query('ROLLBACK'); throw e; }
          expect(await events(), label).toEqual([{ event: 'updated', n: 1 }]);
        }
      }
    } finally {
      if (prev) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'automation.orchestration'`, [JSON.stringify(prev)]);
      await db.query('SELECT pg_advisory_unlock(7704297)');
    }
  }, 600_000);
});
