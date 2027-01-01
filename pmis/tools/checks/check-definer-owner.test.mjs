import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { guardedDefinerProblems, staticProblems } from './check-definer-owner.mjs';

test('static mode proves sweep, revokes and review functions (ARC-19)', () => {
  assert.deepEqual(staticProblems(), []);
});
test('guarded writing definer without caller check fails (ARC-19)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'definer-'));
  mkdirSync(join(dir, '12850_x'));
  writeFileSync(join(dir, '12850_x', 'migration.sql'),
    'CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN DELETE FROM t; END $$;');
  assert.equal(guardedDefinerProblems(dir).length, 1);
  writeFileSync(join(dir, '12850_x', 'migration.sql'),
    'CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN PERFORM public.calc_require_admin(\'x\', true); DELETE FROM t; END $$;');
  assert.deepEqual(guardedDefinerProblems(dir), []);
});

test('guarded writing definer with the app_ctx_legacy door passes (ARC-19)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'definer-'));
  mkdirSync(join(dir, '12850_x'));
  writeFileSync(join(dir, '12850_x', 'migration.sql'),
    'CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN RAISE EXCEPTION \'signed context required\'; END IF; DELETE FROM t; END $$;');
  assert.deepEqual(guardedDefinerProblems(dir), []);
});
