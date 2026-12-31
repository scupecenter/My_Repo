import assert from 'node:assert/strict';
import test from 'node:test';
import { convertAnchorPatches } from './codemod-anchor-patches.mjs';

const PATCH = `DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('job_registry' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'no anchor'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''job_registry'');
    EXECUTE def;
  END IF;
END $$;`;

test('keep-list anchor patch becomes a catalogue row', () => {
  const { sql, converted, unconverted } = convertAnchorPatches(PATCH);
  assert.deepEqual(converted, ['job_registry']);
  assert.deepEqual(unconverted, []);
  assert.match(sql, /cat_reset_table_upsert\('job_registry', 'keep'/);
  assert.doesNotMatch(sql, /pg_get_functiondef/);
});

test('multi-table replacement converts every added table', () => {
  const sql = PATCH.replace("''job_registry''", "''job_registry'', ''audit_log''");
  const r = convertAnchorPatches(sql);
  assert.deepEqual(r.converted, ['job_registry', 'audit_log']);
});

test('unrecognised functiondef patch is reported, never guessed', () => {
  const sql = "DO $$ BEGIN EXECUTE replace(pg_get_functiondef('public.ext_settings_json()'::regprocedure), 'a', 'b'); END $$;";
  const r = convertAnchorPatches(sql);
  assert.deepEqual(r.converted, []);
  assert.equal(r.unconverted.length, 1);
  assert.equal(r.sql, sql);
});

test('clean migration is untouched', () => {
  const sql = "SELECT public.cat_reset_table_upsert('t', 'keep', NULL, NULL, 0, NULL, 'x');";
  assert.deepEqual(convertAnchorPatches(sql), { sql, converted: [], unconverted: [] });
});
