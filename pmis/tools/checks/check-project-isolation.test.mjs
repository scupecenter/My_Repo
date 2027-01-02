import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { guardedIsolationProblems, staticProblems } from './check-project-isolation.mjs';

test('static mode proves guard, sweep, report and mirror (EXC-2488)', () => {
  assert.deepEqual(staticProblems(), []);
});

test('guarded site-bound table without isolation policy fails, sweep call passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isolation-'));
  mkdirSync(join(dir, '202701021900_x'));
  const file = join(dir, '202701021900_x', 'migration.sql');
  writeFileSync(file, 'CREATE TABLE public.t (\n  id uuid PRIMARY KEY,\n  site_id uuid NOT NULL\n);\n');
  assert.equal(guardedIsolationProblems(dir).length, 1);
  writeFileSync(file, 'CREATE TABLE public.t (\n  id uuid PRIMARY KEY,\n  project_id uuid NOT NULL\n);\nSELECT public.project_isolation_sweep();\n');
  assert.deepEqual(guardedIsolationProblems(dir), []);
});

test('guarded writing definer over project rows without guard fails, guard call passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isolation-'));
  mkdirSync(join(dir, '202701021900_x'));
  const file = join(dir, '202701021900_x', 'migration.sql');
  writeFileSync(file,
    'CREATE FUNCTION public.f(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN UPDATE t SET x = 1 WHERE project_id = p; END $$;');
  assert.equal(guardedIsolationProblems(dir).length, 1);
  writeFileSync(file,
    'CREATE FUNCTION public.f(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN PERFORM public.app_project_isolation_require_project(p); UPDATE t SET x = 1 WHERE project_id = p; END $$;');
  assert.deepEqual(guardedIsolationProblems(dir), []);
});
