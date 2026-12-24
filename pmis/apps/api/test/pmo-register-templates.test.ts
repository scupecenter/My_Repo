import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbRcols } from './helpers';
import { recPath, team, withHolders, type Team } from './reg-helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * C3-8 (migration 10423, contract 0.15.10423): PMO register templates — the seeded risks and lessons templates,
 * applying the default risks template (four starter rows, then four rejections on a second apply), the admin
 * management of custom templates, the PMO-type gate, and the site rule of a site-scoped register. The register
 * ids RISK-001..004 are unique to this file, so the parallel files sharing this database do not clash.
 * Tests build on one another, in order.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let risksTeam: Team;
let lessonsTeam: Team;
let lessonsModule = '';
let risksDefaultId = '';
let lessonsDefaultId = '';
let customLessonsId = '';

const REASON = 'C3-8 test';
const LIST = (key: string) => `/pmo-register-templates?register_key=${key}`;
const getRec = async (t: Team, key: string, id: string) =>
  (await t.entry.api.call('get', recPath(key, id))).body as { data: Record<string, unknown>; version: number };

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_RCOLS as string });
  db = await superDbRcols();
  admin = await plainAdmin(app, db, true);
  const defs = (await admin.api.call('get', '/registers')).body.items as { register_key: string; module_key: string; site_scoped: boolean }[];
  const risks = defs.find((d) => d.register_key === 'risks');
  const lessons = defs.find((d) => d.register_key === 'lessons_learned');
  expect(risks).toBeDefined();
  expect(lessons).toBeDefined();
  expect(lessons!.site_scoped).toBe(true);
  lessonsModule = lessons!.module_key;
  // Private region for this suite (seeded regions are 1-7; other suites rewrite their cells in parallel).
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES (94, 'TPL94', 'Templates 94', 'قوالب 94') ON CONFLICT (id) DO NOTHING`);
  risksTeam = await team(app, db, 'risks', risks!.module_key, 94);
  lessonsTeam = await team(app, db, 'lessons_learned', lessonsModule, 94);
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

// Risks is a global register: applying creates global records, so the entry holder is the global
// matrix cell, not the region cell. Parallel files replace that cell too, so restore and retry
// while every row is rejected only for the holder.
const applyRisks = async () => {
  let res!: Awaited<ReturnType<typeof risksTeam.entry.api.call>>;
  for (let i = 0; i < 6; i++) {
    await db.query(`DELETE FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND is_global`);
    const cell = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('risks', 1, 'any_one', NULL, true, now()) RETURNING id`);
    await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [cell.rows[0].id, risksTeam.entry.user.id]);
    res = await risksTeam.entry.api.call('post', `/pmo-register-templates/${risksDefaultId}/apply`, {});
    const rows = (res.body as { rejected_rows?: { reason: string }[] }).rejected_rows ?? [];
    if (!rows.length || !rows.every((r) => /entry holder/i.test(r.reason))) return res;
  }
  return res;
};

describe('pmo register templates', () => {
  it('lists the seeded templates with the current PMO type and the default first', async () => {
    const res = await risksTeam.entry.api.call('get', LIST('risks'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as { register_key: string; current_pmo_type: string; items: { id: string; name_en: string; is_default: boolean; is_system: boolean; enabled_for_current_type: boolean; rows: unknown[] }[] };
    expect(body.register_key).toBe('risks');
    expect(body.current_pmo_type).toBe('controlling');
    expect(body.items.length).toBeGreaterThanOrEqual(1);
    const def = body.items[0]!;
    expect(def.is_default).toBe(true);
    expect(def.is_system).toBe(true);
    expect(def.enabled_for_current_type).toBe(true);
    expect(def.rows.length).toBe(4);
    risksDefaultId = def.id;
    const lessons = (await lessonsTeam.entry.api.call('get', LIST('lessons_learned'))).body as { items: { id: string; is_default: boolean; rows: unknown[] }[] };
    expect(lessons.items[0]!.is_default).toBe(true);
    expect(lessons.items[0]!.rows.length).toBe(3);
    lessonsDefaultId = lessons.items[0]!.id;
  });

  it('applies the default risks template: four rows created, and they exist', async () => {
    const res = await applyRisks();
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as { created: number; rejected: number; created_ids: string[]; rejected_rows: unknown[]; bulk_action_id: string };
    expect(body.created).toBe(4);
    expect(body.rejected).toBe(0);
    expect(body.rejected_rows).toEqual([]);
    expect(body.bulk_action_id).toMatch(/^[0-9a-f-]{36}$/);
    const first = await getRec(risksTeam, 'risks', body.created_ids[0]!);
    expect(first.data.risk_id).toBe('RISK-001');
    expect(first.data.probability).toBe(3);
    expect(first.data.impact).toBe(4);
    const ops = await db.query("SELECT kind, rows_created, status FROM register_bulk_operations WHERE bulk_action_id = $1", [body.bulk_action_id]);
    expect(ops.rows).toHaveLength(1);
    expect(ops.rows[0]).toMatchObject({ kind: 'template_apply', rows_created: 4, status: 'done' });
  });

  it('applying the same template again rejects all four rows (duplicate risk ids)', async () => {
    const res = await applyRisks();
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as { created: number; rejected: number; rejected_rows: { index: number; reason: string }[] };
    expect(body.created).toBe(0);
    expect(body.rejected).toBe(4);
    expect(body.rejected_rows.map((r) => r.index)).toEqual([0, 1, 2, 3]);
    expect(body.rejected_rows[0]!.reason).toMatch(/already exists/i);
  });

  it('a reviewer cannot apply a template', async () => {
    const res = await risksTeam.review.api.call('post', `/pmo-register-templates/${risksDefaultId}/apply`, {});
    expect(res.status).toBe(403);
  });

  it('an admin creates a custom lessons template, and unknown field codes are refused', async () => {
    const bad = await admin.api.call('post', '/pmo-register-templates', {
      register_key: 'lessons_learned', name_en: 'C3-8 bad', rows: [{ no_such_field: 'x' }], reason: REASON,
    });
    expect(bad.status).toBe(422);
    const res = await admin.api.call('post', '/pmo-register-templates', {
      register_key: 'lessons_learned', name_en: 'C3-8 custom lessons', name_ar: 'قالب مخصص', pmo_types: ['controlling', 'directive'],
      rows: [{ lesson_date: '2026-01-06', title: 'C3-8 lesson', category: 'Schedule', lesson: 'Check the delivery date first.' }], reason: REASON,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as { id: string; version: number; is_default: boolean; is_system: boolean };
    expect(body.is_default).toBe(false);
    expect(body.is_system).toBe(false);
    customLessonsId = body.id;
  });

  it('a template for another PMO type is listed as disabled and cannot be applied', async () => {
    const res = await admin.api.call('post', '/pmo-register-templates', {
      register_key: 'risks', name_en: 'C3-8 strategic only', pmo_types: ['strategic'],
      rows: [{ risk_id: 'RISK-C38', risk_statement: 'Strategic only', probability: 1, impact: 1 }], reason: REASON,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const list = (await risksTeam.entry.api.call('get', LIST('risks'))).body as { items: { id: string; name_en: string; enabled_for_current_type: boolean }[] };
    const row = list.items.find((x) => x.name_en === 'C3-8 strategic only');
    expect(row?.enabled_for_current_type).toBe(false);
    const apply = await withHolders(db, risksTeam, () => risksTeam.entry.api.call('post', `/pmo-register-templates/${res.body.id}/apply`, {}));
    expect(apply.status).toBe(422);
    expect(String(JSON.stringify(apply.body))).toMatch(/wrong_pmo_type/);
  });

  it('the shipped default cannot be hidden, the default cannot be hidden, a custom template can', async () => {
    const sys = await admin.api.call('post', `/pmo-register-templates/${lessonsDefaultId}/archive`, { reason: REASON });
    expect(sys.status).toBe(422);
    const makeDefault = await admin.api.call('post', `/pmo-register-templates/${customLessonsId}/default`, { reason: REASON });
    expect(makeDefault.status, JSON.stringify(makeDefault.body)).toBe(200);
    const nowDefault = await admin.api.call('post', `/pmo-register-templates/${customLessonsId}/archive`, { reason: REASON });
    expect(nowDefault.status).toBe(422);
    const back = await admin.api.call('post', `/pmo-register-templates/${lessonsDefaultId}/default`, { reason: REASON });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    const gone = await admin.api.call('post', `/pmo-register-templates/${customLessonsId}/archive`, { reason: REASON });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    const list = (await lessonsTeam.entry.api.call('get', LIST('lessons_learned'))).body as { items: { id: string }[] };
    expect(list.items.some((x) => x.id === customLessonsId)).toBe(false);
    expect(list.items.some((x) => x.id === lessonsDefaultId)).toBe(true);
  });

  it('a site-scoped register needs a site to apply', async () => {
    const noSite = await withHolders(db, lessonsTeam, () => lessonsTeam.entry.api.call('post', `/pmo-register-templates/${lessonsDefaultId}/apply`, {}));
    expect(noSite.status).toBe(422);
    const res = await withHolders(db, lessonsTeam, () => lessonsTeam.entry.api.call('post', `/pmo-register-templates/${lessonsDefaultId}/apply`, { site_id: lessonsTeam.site.id }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as { created: number; rejected: number; created_ids: string[] };
    expect(body.created).toBe(3);
    expect(body.rejected).toBe(0);
    const first = await getRec(lessonsTeam, 'lessons_learned', body.created_ids[0]!);
    expect(first.data.title).toBe('Confirm steel delivery a week before erection');
  });
});
