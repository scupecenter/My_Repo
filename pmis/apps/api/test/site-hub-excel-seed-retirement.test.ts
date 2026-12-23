import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { day, downloadTemplate, fillTemplate, tplTeam, uploadFile } from './tpl-helpers';
import { actor, plainAdmin } from './wf-helpers';

/**
 * Migration 9911 (Master decision 450, item 9663, Site Hub slice 4): the Site Hub structure is
 * system-owned. A clean install carries no Excel origin and no orphan Excel assignment; an
 * upgrade keeps every column, value, identifier, attachment and history row, queues a
 * non-matching column for review without deleting or regenerating it, and re-running the
 * migration neither re-seeds nor duplicates the queue.
 */
let app: NestExpressApplication;
let db: PgClient;
const migrationSql = (): string =>
  readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9911_site_hub_excel_seed_retirement', 'migration.sql'), 'utf8');

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const one = async (sql: string): Promise<Record<string, string>> =>
  (await db.query(sql)).rows[0] as Record<string, string>;

describe('Site Hub Excel seed retirement (9911)', () => {
  it('clean install: system origin only, forced RLS, no orphan Excel assignment, mirror byte-identical', async () => {
    expect((await one(`SELECT count(*)::text AS n FROM master_columns WHERE structure_origin NOT IN ('system', 'review')`)).n).toBe('0');
    expect((await one(`SELECT count(*)::text AS n FROM master_columns WHERE cardinality(site_master_sections) = 0`)).n).toBe('0');
    expect(
      (await one(`SELECT count(*)::text AS n FROM template_task_fields tf WHERE tf.master_col IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM master_columns mc WHERE mc.letter = tf.master_col)`)).n,
    ).toBe('0');
    const rls = await one(
      `SELECT relrowsecurity::text AS enabled, relforcerowsecurity::text AS forced FROM pg_class WHERE relname = 'site_hub_structure_review'`,
    );
    expect(rls).toEqual({ enabled: 'true', forced: 'true' });
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '9911_site_hub_excel_seed_retirement.sql'), 'utf8');
    expect(mirror).toBe(migrationSql());
    // Every added column is queued at any Master order: no ord condition narrows the queue.
    expect(migrationSql()).not.toContain('ord > 187');
  });

  it('the system code carries no Excel range seed or fallback to regenerate sections from', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'views', 'site-master-sections.ts'), 'utf8');
    expect(src).not.toContain('SITE_MASTER_DEFAULT_RANGES');
    expect(src).not.toContain('defaultSectionsByOrd');
    expect(src).not.toContain('0101');
  });

  it('import is values-only in behaviour: a changed structure is refused before staging, values stage', async () => {
    // The register suites that rewrite cells and fields share advisory lock 770101.
    await db.query('SELECT pg_advisory_lock(770101)');
    try {
      const t = await tplTeam(app, db, 'gecol', 'gecol', 5);
      const dl = await downloadTemplate(t.entry.api, 'TPL-GECOL');
      expect(dl.status).toBe(200);
      const batches = async (): Promise<string> =>
        (await one(`SELECT count(*)::text AS n FROM import_batches WHERE uploaded_by = '${t.entry.user.id}'`)).n ?? '';
      const columns = async (): Promise<string> => (await one(`SELECT count(*)::text AS n FROM master_columns`)).n ?? '';
      const batchesBefore = await batches();
      const columnsBefore = await columns();
      // A renamed header and an added column are structure changes: refused, nothing staged,
      // no column created or redefined by the file.
      const renamed = await fillTemplate(dl.buffer, [], {
        edit: (wb) => { wb.getWorksheet('Data')!.getRow(1).getCell(2).value = 'GECOL PR Number'; },
      });
      const refused = await uploadFile(t.entry.api, renamed);
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'template_rejected', reason: 'checksum_mismatch' });
      const wider = await fillTemplate(dl.buffer, [], {
        edit: (wb) => { wb.getWorksheet('Data')!.getRow(1).getCell(40).value = 'Extra structure'; },
      });
      expect((await uploadFile(t.entry.api, wider)).body).toMatchObject({ code: 'template_rejected', reason: 'checksum_mismatch' });
      expect(await batches()).toBe(batchesBefore);
      expect(await columns()).toBe(columnsBefore);
      // The same issued template carrying values only stages for preview and validation, and
      // still creates no structure: the system alone defines the columns.
      const filled = await fillTemplate(dl.buffer, [{
        'Site ID': t.site.code, 'GECOL PR No.': 'GP-9911', 'GECOL Request Date': day('2026-01-06'), 'GECOL Contractor': 'Contractor 9911',
      }]);
      const up = await uploadFile(t.entry.api, filled, 'gecol-values.xlsx');
      expect(up.status).toBe(202);
      expect(up.body).toMatchObject({ template_id: 'TPL-GECOL', status: 'validated', register_key: 'gecol' });
      expect(up.body.counts).toMatchObject({ create: 1, error: 0 });
      expect(Number(await batches())).toBe(Number(batchesBefore) + 1);
      expect(await columns()).toBe(columnsBefore);
    } finally {
      await db.query('SELECT pg_advisory_unlock(770101)');
    }
  });

  it('both doors are granted to sham_app and pmis_app, never to PUBLIC', async () => {
    const roles = (await db.query(
      `SELECT rolname FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app') ORDER BY rolname`,
    )).rows.map((r: { rolname: string }) => r.rolname);
    expect(roles).toContain('sham_app');
    for (const role of roles) {
      const g = await one(
        `SELECT has_function_privilege('${role}', 'site_hub_structure_review_json()', 'EXECUTE')::text AS read_door,
                has_function_privilege('${role}', 'site_hub_structure_review_decide(uuid,text,text)', 'EXECUTE')::text AS decide_door`,
      );
      expect(g).toEqual({ read_door: 'true', decide_door: 'true' });
    }
    const pub = await one(
      `SELECT has_function_privilege('public', 'site_hub_structure_review_json()', 'EXECUTE')::text AS read_door,
              has_function_privilege('public', 'site_hub_structure_review_decide(uuid,text,text)', 'EXECUTE')::text AS decide_door`,
    );
    expect(pub).toEqual({ read_door: 'false', decide_door: 'false' });
  });

  it('orphan narrowing: only the proven TPL-MASTER part is deleted, the rest is kept and queued', async () => {
    // Orphans cannot be inserted while the foreign keys stand, so the probe runs in one
    // transaction with replica role (the late-bound-key install the guard exists for) and
    // rolls back: nothing of the probe survives.
    await db.query('BEGIN');
    try {
      await db.query(`SET LOCAL session_replication_role = 'replica'`);
      await db.query(
        `INSERT INTO template_definitions (template_id, name, target_entity, kind)
         VALUES ('TPL-MASTER', 'Master probe', 'sites', 'master') ON CONFLICT (template_id) DO NOTHING`,
      );
      const field = (await db.query(
        `INSERT INTO template_task_fields (task_code, field_key, label, master_col)
         VALUES ('PROBE9911', 'v:probe_9911', 'Orphan probe field', 'ZZNOPE') RETURNING id::text AS id`,
      )).rows[0] as { id: string };
      await db.query(
        `INSERT INTO template_parts (template_id, register_key, sheet_name) VALUES
           ('TPL-MASTER', 'no_such_register_9911', 'Probe Master'),
           ('TPL-PROBE-9911', 'no_such_register_9911', 'Probe Other')`,
      );
      await db.query(migrationSql());
      // The task input definition row is never deleted; its orphan assignment is queued.
      expect((await one(`SELECT count(*)::text AS n FROM template_task_fields WHERE id = '${field.id}'`)).n).toBe('1');
      expect((await one(
        `SELECT count(*)::text AS n FROM site_hub_structure_review
          WHERE subject_kind = 'template_task_field' AND subject_key = '${field.id}'
            AND reason = 'orphan_assignment' AND status = 'pending'`,
      )).n).toBe('1');
      // The proven TPL-MASTER orphan part is deleted; the unproven part is kept and queued.
      expect((await one(
        `SELECT count(*)::text AS n FROM template_parts WHERE template_id = 'TPL-MASTER' AND register_key = 'no_such_register_9911'`,
      )).n).toBe('0');
      expect((await one(
        `SELECT count(*)::text AS n FROM template_parts WHERE template_id = 'TPL-PROBE-9911' AND register_key = 'no_such_register_9911'`,
      )).n).toBe('1');
      expect((await one(
        `SELECT count(*)::text AS n FROM site_hub_structure_review
          WHERE subject_kind = 'template_part' AND subject_key = 'TPL-PROBE-9911:no_such_register_9911'
            AND reason = 'orphan_assignment' AND status = 'pending'`,
      )).n).toBe('1');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the queue is read and decided through the API, documented, and a decision survives a re-run', async () => {
    await db.query(
      `INSERT INTO master_columns (ord, letter, group_top, group_mid, name, header, owner, site_master_sections, is_added, display_order, source_kind)
       VALUES (9912, 'ZZ9912', 'REVIEW', 'Review', 'Decision probe', 'Decision probe / 9912', 'identity', ARRAY['cw'], true, 9912, 'not_tracked')
       ON CONFLICT (ord) DO NOTHING`,
    );
    try {
      await db.query(migrationSql());
      const admin = await plainAdmin(app, db);
      const queue = await admin.api.call('get', '/site-master/structure-review');
      expect(queue.status).toBe(200);
      const row = (queue.body.items as Record<string, unknown>[]).find((r) => r.master_ord === 9912);
      expect(row).toMatchObject({ subject_kind: 'master_column', letter: 'ZZ9912', reason: 'added_outside_system_template', status: 'pending' });
      // A user without admin.settings edit neither reads nor decides the queue.
      const stranger = await actor(app, db, { grants: G('sites', 'view'), regions: [5], modules: null });
      expect((await stranger.api.call('get', '/site-master/structure-review')).status).toBe(403);
      expect((await stranger.api.call('post', `/site-master/structure-review/${row!.id}/decision`, { decision: 'accept_system', note: 'Not my queue' })).status).toBe(403);
      // keep_review: documented, origin stays review, the row leaves the pending queue.
      const kept = await admin.api.call('post', `/site-master/structure-review/${row!.id}/decision`, { decision: 'keep_review', note: 'Waiting for the owner' });
      expect(kept.status).toBe(200);
      expect(kept.body).toMatchObject({ status: 'dismissed', structure_origin: 'review', decide_note: 'Waiting for the owner' });
      expect((await one(`SELECT structure_origin FROM master_columns WHERE ord = 9912`)).structure_origin).toBe('review');
      expect((await one(
        `SELECT count(*)::text AS n FROM audit_log WHERE action = 'site_hub_structure_review_decided' AND entity_id = '${row!.id}'`,
      )).n).toBe('1');
      // Deciding twice is refused, and re-running the migration does not re-queue the decision.
      expect((await admin.api.call('post', `/site-master/structure-review/${row!.id}/decision`, { decision: 'accept_system', note: 'Second decision' })).status).toBe(409);
      await db.query(migrationSql());
      expect((await one(
        `SELECT count(*)::text AS n FROM site_hub_structure_review WHERE master_ord = 9912 AND status = 'pending'`,
      )).n).toBe('0');
      // A changed column is queued again; accept_system returns it to the system definition.
      await db.query(`UPDATE master_columns SET site_master_sections = ARRAY['te'] WHERE ord = 9912`);
      await db.query(migrationSql());
      const again = await admin.api.call('get', '/site-master/structure-review');
      const row2 = (again.body.items as Record<string, unknown>[]).find((r) => r.master_ord === 9912);
      expect(row2).toBeTruthy();
      const accepted = await admin.api.call('post', `/site-master/structure-review/${row2!.id}/decision`, { decision: 'accept_system', note: 'Adopted as system structure' });
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ status: 'resolved', structure_origin: 'system' });
      expect((await one(`SELECT structure_origin FROM master_columns WHERE ord = 9912`)).structure_origin).toBe('system');
      await db.query(migrationSql());
      expect((await one(
        `SELECT count(*)::text AS n FROM site_hub_structure_review WHERE master_ord = 9912 AND status = 'pending'`,
      )).n).toBe('0');
      expect((await one(`SELECT structure_origin FROM master_columns WHERE ord = 9912`)).structure_origin).toBe('system');
    } finally {
      await db.query(`DELETE FROM site_hub_structure_review WHERE master_ord = 9912`);
      await db.query(`DELETE FROM master_columns WHERE ord = 9912`);
    }
  });

  it('upgrade and re-migration preserve everything and queue the non-matching column exactly once', async () => {
    const before = await one(
      `SELECT (SELECT count(*) FROM master_columns)::text AS columns,
              (SELECT count(*) FROM sites)::text AS sites,
              (SELECT count(*) FROM audit_log WHERE action <> 'site_hub_excel_seed_retired')::text AS audit`,
    );
    await db.query(
      `INSERT INTO master_columns (ord, letter, group_top, group_mid, name, header, owner, site_master_sections, is_added, display_order, source_kind)
       VALUES (9911, 'ZZ9911', 'REVIEW', 'Review', 'Review probe', 'Review probe / 9911', 'identity', ARRAY['cw'], true, 9911, 'not_tracked')
       ON CONFLICT (ord) DO NOTHING`,
    );
    try {
      await db.query(migrationSql());
      await db.query(migrationSql());
      const col = await one(
        `SELECT letter, header, structure_origin, site_master_sections::text AS sections FROM master_columns WHERE ord = 9911`,
      );
      expect(col.letter).toBe('ZZ9911');
      expect(col.header).toBe('Review probe / 9911');
      expect(col.structure_origin).toBe('review');
      expect(col.sections).toBe('{cw}');
      expect(
        (await one(`SELECT count(*)::text AS n FROM site_hub_structure_review
                      WHERE master_ord = 9911 AND reason = 'added_outside_system_template' AND status = 'pending'`)).n,
      ).toBe('1');
      const after = await one(
        `SELECT (SELECT count(*) FROM master_columns)::text AS columns,
                (SELECT count(*) FROM sites)::text AS sites,
                (SELECT count(*) FROM audit_log WHERE action <> 'site_hub_excel_seed_retired')::text AS audit`,
      );
      expect(
        (await one(`SELECT reason FROM site_hub_structure_review WHERE master_ord = 9911 AND status = 'pending'`)).reason,
      ).toBe('added_outside_system_template');
      // Parallel suites may also add columns/sites on the shared database; preservation
      // is asserted as never shrinking, with the probe column itself checked above.
      expect(Number(after.columns)).toBeGreaterThanOrEqual(Number(before.columns) + 1);
      expect(Number(after.sites)).toBeGreaterThanOrEqual(Number(before.sites));
      // Suites run in parallel on one shared database and append audit rows throughout,
      // so history can only be asserted never to shrink here; the retired row itself is
      // asserted exactly once below, and audit_log is append-only by trigger.
      expect(Number(after.audit)).toBeGreaterThanOrEqual(Number(before.audit));
      expect((await one(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'site_hub_excel_seed_retired'`)).n).toBe('1');
    } finally {
      await db.query(`DELETE FROM site_hub_structure_review WHERE master_ord = 9911`);
      await db.query(`DELETE FROM master_columns WHERE ord = 9911`);
    }
  });
});
