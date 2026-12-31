import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  JOB_STAGES, ROUTE_FATES, SINGLE_MASTER_IMPORT, jobActions,
} from '../src/document-lifecycle/job-actions.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312603_dom27_document_engine_screen.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312603_dom27_document_engine_screen/migration.sql'),
  'utf8');
const adr = readFileSync(
  join(root, 'docs/adr/0019-document-engine-single-import.md'), 'utf8');

describe('DOM-27 document engine screen', () => {
  it('each job state has its action', () => {
    expect(jobActions('import', 'preview')).toContain('submit');
    expect(jobActions('import', 'awaiting_approval')).toEqual(
      expect.arrayContaining(['approve', 'reject']));
    expect(jobActions('import', 'applied')).toContain('rollback');
    expect(jobActions('master_import', 'preview')).toEqual(
      expect.arrayContaining(['diffs', 'apply']));
    expect(jobActions('export', 'exported')).toEqual(['download']);
    for (const stage of JOB_STAGES) {
      for (const kind of ['import', 'master_import']) {
        expect(jobActions(kind, stage).length).toBeGreaterThan(0);
      }
    }
  });

  it('every route has a UI caller or is gone; one master import', () => {
    expect(SINGLE_MASTER_IMPORT).toBe('/data-hub/master-import');
    expect(ROUTE_FATES).toHaveLength(14);
    expect(ROUTE_FATES.every((r) => r.fate === 'ui' || r.fate === 'removed'))
      .toBe(true);
    for (const r of ROUTE_FATES) expect(sql).toContain(r.route);
    expect(adr).toContain('/data-hub/master-import');
  });

  it('migration+mirror identical; route fates and settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'document_engine_route_fates', 'document_engine_route_fates_json',
      'without_use', '"enabled":false',
    ]) {
      expect(sql).toContain(s);
    }
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('DOM-27 execution proof as sham_app', () => {
  it('document engine route fates execute as sham_app admin; direct empty; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const fates = await asApp(async () => (await execDb.query(
        `SELECT public.document_engine_route_fates_json() AS j`)).rows[0].j);
      expect(fates.single_master_import).toBe('/data-hub/master-import');
      expect(Array.isArray(fates.routes)).toBe(true);
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.document_engine_route_fates`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.document_engine_route_fates_json()`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
