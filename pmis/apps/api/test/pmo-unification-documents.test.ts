import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assign, beginAs, grantProfile, loggedIn, makeAdmin, makeUser, startApp, superDb, type Api } from './helpers';

/**
 * Migration 9492 (Master decision 397): documents and library is one central PMO
 * register read from two perspectives (PMO read-only portfolio, PMIS project/site records),
 * with mandatory project/plan/request/responsible/due linkage enforced as a whole, project
 * isolation in row security, and no second register and no per-project copy. Two projects on
 * the one register must not leak into each other in either perspective.
 */
const TAG = randomBytes(3).toString('hex').toUpperCase();
const LOCK = 770601; // one test file at a time may change multi_project.config on the shared database
const ON = { enabled: true, isolation: true };
let app: NestExpressApplication;
let db: PgClient;
let lockDb: PgClient;
let memberA: string;
let outsider: string;
let adminId: string;
let adminApi: Api;
let memberApi: Api;
let projectA: string;
let projectB: string;
let codeA: string;
let codeB: string;
let siteA: string;
let siteB: string;
let tplCentral: string;
let tplA: string;
let tplB: string;
let genA: string;
let genB: string;
let before: { value: unknown; had: boolean };

const writeConfig = async (v: Record<string, unknown> | null) => {
  if (v === null) {
    await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
    return;
  }
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('multi_project.config', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(v)],
  );
};
/** Isolation is on only inside the test body; the original setting row is put back afterwards. */
const withIsolation = async (fn: () => Promise<void>) => {
  await writeConfig(ON);
  try {
    await fn();
  } finally {
    await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  }
};

/** Runs one statement as sham_app for a person, in a transaction that is always rolled back. */
const asUser = async <T>(userId: string, fn: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE sham_app');
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
};
const linkage = (project: string) => ({
  project_ref: project, plan_item_ref: `PLAN-${TAG}`, pmo_request_ref: `REQ-${TAG}`,
  responsible_ref: `RESP-${TAG}`, due_date: '2027-01-31',
});

beforeAll(async () => {
  lockDb = await superDb();
  await lockDb.query('SELECT pg_advisory_lock($1)', [LOCK]);
  app = await startApp();
  db = await superDb();
  const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };

  const member = await makeUser(db);
  memberA = member.id;
  await assign(db, memberA);
  await grantProfile(db, memberA, [['sites.documents', 'view'], ['sites.documents', 'download_documents'], ['sites', 'view']]);
  outsider = (await makeUser(db)).id;
  await assign(db, outsider);
  const admin = await makeAdmin(db);
  adminId = admin.id;
  adminApi = await loggedIn(app, admin);
  memberApi = await loggedIn(app, member);

  codeA = `ZA${TAG}`;
  codeB = `ZB${TAG}`;
  projectA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'documents A') RETURNING id`, [codeA])).rows[0].id;
  projectB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'documents B') RETURNING id`, [codeB])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, memberA]);

  const mkSite = async (suffix: string, project: string) =>
    (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
      [`ZZ-DOC-${TAG}-${suffix}`, project],
    )).rows[0].id as string;
  siteA = await mkSite('A', projectA);
  siteB = await mkSite('B', projectB);
  const mkTask = async (site: string) =>
    (await db.query(
      `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, updated_at)
       SELECT s.id, 1, td.id, 'entry', 0, 2, now()
       FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B11'
       WHERE s.id = $1 RETURNING id`,
      [site],
    )).rows[0].id as string;
  const taskA = await mkTask(siteA);
  const taskB = await mkTask(siteB);
  const docType = (await db.query(`SELECT id FROM document_types WHERE is_active ORDER BY code LIMIT 1`)).rows[0].id as string;

  const mkTpl = async (suffix: string, link: ReturnType<typeof linkage> | null) =>
    (await db.query(
      `INSERT INTO library_form_templates
         (code, version, name_en, doc_type_id, trigger_task_code, numbering_pattern, html, sha256, status, created_by,
          project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date)
       VALUES ($1, 1, $1, $2, 'B11', 'DOC-{YYYY}-{SEQ:4}', '<p>form</p>', repeat('a', 64), 'approved', $3,
               $4, $5, $6, $7, $8) RETURNING id`,
      [`DOC${TAG}-${suffix}`, docType, adminId,
       link?.project_ref ?? null, link?.plan_item_ref ?? null, link?.pmo_request_ref ?? null,
       link?.responsible_ref ?? null, link?.due_date ?? null],
    )).rows[0].id as string;
  tplCentral = await mkTpl('C', null);
  tplA = await mkTpl('A', linkage(codeA));
  tplB = await mkTpl('B', linkage(codeB));

  const mkGen = async (suffix: string, site: string, task: string, link: ReturnType<typeof linkage>) =>
    (await db.query(
      `INSERT INTO library_generated_docs
         (template_id, number, site_id, region_id, task_id, doc_type_id, status, data, html, generated_by,
          project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date)
       VALUES ($1, $2, $3, 1, $4, $5, 'generated', '{}'::jsonb, '<p>doc</p>', $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [tplCentral, `DOC-${TAG}-${suffix}`, site, task, docType, adminId,
       link.project_ref, link.plan_item_ref, link.pmo_request_ref, link.responsible_ref, link.due_date],
    )).rows[0].id as string;
  genA = await mkGen('A', siteA, taskA, linkage(codeA));
  genB = await mkGen('B', siteB, taskB, linkage(codeB));

  for (const site of [siteA, siteB]) {
    await db.query(
      `INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, 1, $2, 'missing')`,
      [site, docType],
    );
  }
});

afterAll(async () => {
  await db.query(`DELETE FROM library_generated_docs WHERE id = ANY($1::uuid[])`, [[genA, genB]]);
  await db.query(`DELETE FROM library_form_templates WHERE id = ANY($1::uuid[])`, [[tplCentral, tplA, tplB]]);
  await db.query(`DELETE FROM document_slots WHERE site_id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM document_task_snapshots WHERE task_id IN (SELECT id FROM task_instances WHERE site_id = ANY($1::uuid[]))`, [[siteA, siteB]]);
  await db.query(`DELETE FROM task_instances WHERE site_id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  await db.end();
  await app.close();
  await lockDb.query('SELECT pg_advisory_unlock($1)', [LOCK]);
  await lockDb.end();
});

describe('PMO unification documents and library (9492)', () => {
  it('carries the five linkage columns, the all-or-nothing check and the isolation policy on both tables, and re-runs cleanly', async () => {
    for (const table of ['library_form_templates', 'library_generated_docs']) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [table],
      );
      expect(c.rows, table).toHaveLength(5);
      const chk = await db.query(
        `SELECT 1 FROM pg_constraint WHERE conname = $1 AND contype = 'c'`, [`${table}_pmo_linkage_check`]);
      expect(chk.rowCount, table).toBe(1);
      const pol = await db.query(
        `SELECT permissive FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname = 'pmo_project_isolation'`,
        [table]);
      expect(pol.rows, table).toEqual([{ permissive: 'RESTRICTIVE' }]);
    }
    // prisma and mirror are byte-identical, and applying the migration again changes nothing
    const prisma = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9492_pmo_unification_documents', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '9492_pmo_unification_documents.sql'), 'utf8');
    expect(mirror).toBe(prisma);
    await db.query(prisma);
    await db.query(prisma);
    const n = await db.query(
      `SELECT count(*)::int AS n FROM library_form_templates WHERE id = ANY($1::uuid[])`, [[tplCentral, tplA, tplB]]);
    expect(n.rows[0].n).toBe(3);
  });

  it('refuses partial linkage on every write path and accepts the whole linkage', async () => {
    const partialTpl = db.query(
      `INSERT INTO library_form_templates
         (code, version, name_en, doc_type_id, trigger_task_code, numbering_pattern, html, sha256, status, created_by, project_ref)
       SELECT $1, 1, $1, id, 'B11', 'DOC-{YYYY}-{SEQ:4}', '<p>x</p>', repeat('b', 64), 'draft', $2, $3
       FROM document_types WHERE is_active ORDER BY code LIMIT 1`,
      [`DOC${TAG}-P`, adminId, codeA],
    );
    await expect(partialTpl).rejects.toMatchObject({ code: '23514' });
    const partialUpd = db.query(`UPDATE library_generated_docs SET plan_item_ref = NULL WHERE id = $1`, [genA]);
    await expect(partialUpd).rejects.toMatchObject({ code: '23514' });
    const blank = db.query(`UPDATE library_form_templates SET responsible_ref = '   ' WHERE id = $1`, [tplA]);
    await expect(blank).rejects.toMatchObject({ code: '23514' });
  });

  it('the linkage door enforces the whole linkage, a real project, and the creating door rights', async () => {
    await asUser(adminId, async () => {
      const partial = db.query(`SELECT lib_pmo_linkage_set('template', $1::uuid, $2::jsonb)`, [
        tplCentral, JSON.stringify({ project_ref: codeA }),
      ]);
      await expect(partial).rejects.toThrow(/mandatory as a whole/);
    });
    await asUser(adminId, async () => {
      const unknown = db.query(`SELECT lib_pmo_linkage_set('template', $1::uuid, $2::jsonb)`, [
        tplCentral, JSON.stringify(linkage(`NOPE-${TAG}`)),
      ]);
      await expect(unknown).rejects.toThrow(/does not exist/);
    });
    // a plain member holds no configuration right: the template door refuses them
    await asUser(memberA, async () => {
      const refused = db.query(`SELECT lib_pmo_linkage_set('template', $1::uuid, $2::jsonb)`, [
        tplCentral, JSON.stringify(linkage(codeA)),
      ]);
      await expect(refused).rejects.toThrow();
    });
    // the whole linkage sets and clears through the door (rolled back with the transaction)
    await asUser(adminId, async () => {
      const set = await db.query(`SELECT lib_pmo_linkage_set('template', $1::uuid, $2::jsonb) AS j`, [
        tplCentral, JSON.stringify(linkage(projectA)),
      ]);
      expect(set.rows[0].j).toMatchObject({ project_ref: codeA, due_date: '2027-01-31' });
      const cleared = await db.query(`SELECT lib_pmo_linkage_set('template', $1::uuid, NULL) AS j`, [tplCentral]);
      expect(cleared.rows[0].j.project_ref).toBeNull();
    });
  });

  it('two projects, no leak: row security hides the other project in list and by direct id', async () => {
    await withIsolation(async () => {
      const tplCodes = async (user: string) =>
        asUser(user, async () =>
          (await db.query(`SELECT code FROM library_form_templates WHERE code LIKE $1 ORDER BY code`, [`DOC${TAG}-%`]))
            .rows.map((r) => (r.code as string).slice(-1)));
      const genNums = async (user: string) =>
        asUser(user, async () =>
          (await db.query(`SELECT number FROM library_generated_docs WHERE number LIKE $1 ORDER BY number`, [`DOC-${TAG}-%`]))
            .rows.map((r) => (r.number as string).slice(-1)));
      expect(await tplCodes(memberA)).toEqual(['A', 'C']);
      expect(await tplCodes(outsider)).toEqual(['C']);
      expect(await tplCodes(adminId)).toEqual(['A', 'B', 'C']);
      expect(await genNums(memberA)).toEqual(['A']);
      expect(await genNums(outsider)).toEqual([]);
      expect(await genNums(adminId)).toEqual(['A', 'B']);
      // direct access by id to the other project's rows: nothing, not even existence
      await asUser(memberA, async () => {
        const t = await db.query(`SELECT id FROM library_form_templates WHERE id = $1`, [tplB]);
        expect(t.rowCount).toBe(0);
        const g = await db.query(
          `SELECT id, project_ref FROM library_generated_docs WHERE id = $1`, [genB]);
        expect(g.rowCount).toBe(0);
      });
    });
  });

  it('two perspectives on the one register: PMO portfolio reads all allowed, PMIS reads its project only, PMO never writes', async () => {
    await withIsolation(async () => {
      const rowsOf = (body: { items: { site_id: string }[] }) =>
        [...new Set(body.items.map((i) => i.site_id))].filter((id) => id === siteA || id === siteB).sort();

      const q = `q=ZZ-DOC-${TAG}-A,ZZ-DOC-${TAG}-B`;
      const pmo = await adminApi.call('get', `/library/archive?view=rows&perspective=pmo&limit=200&${q}`);
      expect(pmo.status).toBe(200);
      expect(pmo.body.perspective).toEqual({ perspective: 'pmo', scope: 'portfolio', writes: false, project_id: null });
      expect(rowsOf(pmo.body)).toEqual([siteA, siteB].sort());

      const pmisA = await memberApi.call('get', `/library/archive?view=rows&perspective=pmis&project_id=${projectA}&limit=200&${q}`);
      expect(pmisA.status).toBe(200);
      expect(pmisA.body.perspective).toEqual({ perspective: 'pmis', scope: 'project-site', writes: true, project_id: projectA });
      expect(rowsOf(pmisA.body)).toEqual([siteA]);

      // the member asking for the other project in either perspective still sees none of it
      const pmisB = await memberApi.call('get', `/library/archive?view=rows&perspective=pmis&project_id=${projectB}&limit=200&${q}`);
      expect(pmisB.status).toBe(200);
      expect(rowsOf(pmisB.body)).toEqual([]);
      const pmoB = await memberApi.call('get', `/library/archive?view=rows&perspective=pmo&project_id=${projectB}&limit=200&${q}`);
      expect(rowsOf(pmoB.body)).toEqual([]);

      // the grid is the same register: the project perspective lists that project's sites only
      const grid = await memberApi.call('get', `/documents/grid?perspective=pmis&project_id=${projectA}&limit=200&site_code=ZZ-DOC-${TAG}-A,ZZ-DOC-${TAG}-B`);
      expect(grid.status).toBe(200);
      expect(grid.body.perspective).toMatchObject({ perspective: 'pmis', writes: true, project_id: projectA });
      const gridSites = (grid.body.rows as { site_id: string }[]).map((r) => r.site_id)
        .filter((id) => id === siteA || id === siteB);
      expect(gridSites).toEqual([siteA]);

      // forms: the project perspective sees central and its own linked forms, never the other's
      const forms = await memberApi.call('get', `/library/forms?perspective=pmis&project_id=${projectA}`);
      expect(forms.status).toBe(200);
      const formCodes = (forms.body.items as { code: string }[]).map((i) => i.code)
        .filter((c) => c.startsWith(`DOC${TAG}-`)).sort();
      expect(formCodes).toEqual([`DOC${TAG}-A`, `DOC${TAG}-C`]);

      // validation: an explicit project perspective names its project; unknown perspectives refuse
      expect((await memberApi.call('get', '/library/archive?view=rows&perspective=pmis')).status).toBe(422);
      expect((await memberApi.call('get', '/library/archive?view=rows&perspective=bogus')).status).toBe(422);
      expect((await memberApi.call('get', '/documents/grid?perspective=pmis')).status).toBe(422);

      // PMO never writes: generation, void and template save declaring the PMO perspective refuse
      const gen = await adminApi.call('post', `/library/forms/${tplCentral}/generate`, { site_id: siteA, perspective: 'pmo' });
      expect(gen.status).toBe(403);
      const voided = await adminApi.call('post', `/library/generated/${genA}/void`, { reason: 'pmo write attempt', perspective: 'pmo' });
      expect(voided.status).toBe(403);
      const save = await adminApi.call('post', '/library/form-templates')
        .field('code', `DOC${TAG}-W`).field('name_en', 'PMO write').field('doc_code', 'A2')
        .field('trigger_task_code', 'B11').field('numbering_pattern', 'DOC-{YYYY}-{SEQ:4}')
        .field('reason', 'pmo write attempt').field('perspective', 'pmo')
        .attach('file', Buffer.from('<p>form</p>', 'utf8'), { filename: 'form.html', contentType: 'text/html' });
      expect(save.status).toBe(403);
    });
  });
});
