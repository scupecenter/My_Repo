-- 4037_data_reset_test_batches: the project data reset can be narrowed to test or demo data (Data entry proposal P1, the fourth narrowing, gap DAY1-33).
-- Mirror: db/sql/4037_data_reset_test_batches.sql (kept identical to prisma/migrations/4037_data_reset_test_batches/migration.sql). The contract of the reset is docs/ops/data-reset.md.
--
--   Nothing in the schema said what is test or demo data. A System Admin now marks an import batch as test data (import_batches.is_test, default false, reversible,
--   audited), and the narrowing of 0370 gets one more key, test_data: true = only the register entities that came in through a batch marked as test data (the
--   historical-direct batch of the record or the batch of its row, as the batch filter does). Like every narrowing key it must match together with the others, it is
--   part of the scope (scope.narrow, so of scope_hash and approved_scope_hash), the scope of a request never changes, and the same parts are narrowable.
--   Limit: only data that came in through an import batch can be marked; a record typed by hand has no batch.
--   One new column on an existing table; no new table, no policy, no grant, no permission key, no guard changed. The mark is set only by a System Admin with a
--   step-up (data_reset_require_admin(true), the gate the reset itself uses) through admin_import_batch_set_test, which writes an audit row.
--   The stored function texts of data_reset_core and data_reset_narrow_options are patched in place (idempotent, as 0370 did), data_reset_narrow_norm is replaced.

-- 1. The mark.
ALTER TABLE import_batches ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

-- 2. The filter in its normal form: 0370 plus test_data (true or absent; false is the same as absent).
CREATE OR REPLACE FUNCTION data_reset_narrow_norm(p_narrow jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; bats uuid[]; d_from date; d_to date; test boolean := false; k text; bad text;
BEGIN
  IF p_narrow IS NULL OR p_narrow = 'null'::jsonb THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_narrow) <> 'object' THEN
    PERFORM public.data_reset_err(422, 'validation_failed', 'narrow must be an object');
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_narrow) LOOP
    IF k NOT IN ('regions', 'batches', 'from', 'to', 'test_data') THEN
      PERFORM public.data_reset_err(422, 'validation_failed', format('unknown narrow key: %s', left(k, 40)));
    END IF;
  END LOOP;
  BEGIN
    regs := ARRAY(SELECT DISTINCT x::int FROM jsonb_array_elements_text(coalesce(p_narrow -> 'regions', '[]'::jsonb)) x ORDER BY 1);
    bats := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_narrow -> 'batches', '[]'::jsonb)) x ORDER BY 1);
    d_from := nullif(p_narrow ->> 'from', '')::date;
    d_to := nullif(p_narrow ->> 'to', '')::date;
    IF (p_narrow -> 'test_data') IS NOT NULL THEN
      IF jsonb_typeof(p_narrow -> 'test_data') <> 'boolean' THEN RAISE EXCEPTION 'test_data is true or false'; END IF;
      test := (p_narrow ->> 'test_data')::boolean;
    END IF;
  EXCEPTION WHEN others THEN
    PERFORM public.data_reset_err(422, 'validation_failed', 'narrow has a value of the wrong kind (regions: ids, batches: ids, from/to: YYYY-MM-DD, test_data: true or false)');
  END;
  IF cardinality(regs) > 50 OR cardinality(bats) > 50 THEN
    PERFORM public.data_reset_err(422, 'validation_failed', 'at most 50 regions and 50 batches');
  END IF;
  IF cardinality(regs) = 0 AND cardinality(bats) = 0 AND d_from IS NULL AND d_to IS NULL AND NOT test THEN RETURN NULL; END IF;
  IF d_from IS NOT NULL AND d_to IS NOT NULL AND d_from > d_to THEN
    PERFORM public.data_reset_err(422, 'validation_failed', 'the period starts after it ends');
  END IF;
  SELECT string_agg(x::text, ', ') INTO bad FROM unnest(regs) x WHERE NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id = x);
  IF bad IS NOT NULL THEN PERFORM public.data_reset_err(422, 'validation_failed', format('unknown region: %s', bad)); END IF;
  SELECT string_agg(x::text, ', ') INTO bad FROM unnest(bats) x WHERE NOT EXISTS (SELECT 1 FROM public.import_batches b WHERE b.id = x);
  IF bad IS NOT NULL THEN PERFORM public.data_reset_err(422, 'validation_failed', format('unknown import batch: %s', bad)); END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('version', 1, 'regions', to_jsonb(regs), 'batches', to_jsonb(bats), 'from', d_from, 'to', d_to,
                                              'test_data', CASE WHEN test THEN to_jsonb(true) ELSE NULL END));
END $$;

-- 3. The core: the entities that match must also come from a batch marked as test data when test_data is given.
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('f_test' IN def) = 0 THEN
    n := 'f_regs int[]; f_bats uuid[]; f_from date; f_to date;';
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: narrow declarations not found'; END IF;
    def := replace(def, n, 'f_regs int[]; f_bats uuid[]; f_from date; f_to date; f_test boolean;');
    n := E'f_from := (nj ->> ''from'')::date; f_to := (nj ->> ''to'')::date;';
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: narrow period line not found'; END IF;
    def := replace(def, n, n || E'\n      f_test := coalesce((nj ->> ''test_data'')::boolean, false);');
    n := 'ibr.batch_id = ANY (f_bats))))';
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: batch filter not found'; END IF;
    def := replace(def, n, 'ibr.batch_id = ANY (f_bats)))' || E'\n'
      || '                        AND (NOT f_test OR rr.historical_direct_batch_id IN (SELECT tb.id FROM public.import_batches tb WHERE tb.is_test)' || E'\n'
      || '                             OR rr.batch_row_id IN (SELECT tr.id FROM public.import_batch_rows tr JOIN public.import_batches tb2 ON tb2.id = tr.batch_id WHERE tb2.is_test)))');
    EXECUTE def;
  END IF;
END $$;

-- 4. What the picker offers: each batch says whether it is marked.
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.data_reset_narrow_options(text)'::regprocedure);
  IF position('is_test' IN def) = 0 THEN
    n := '''historical_load'', x.historical_load)';
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_narrow_options: batch keys not found'; END IF;
    def := replace(def, n, '''historical_load'', x.historical_load, ''is_test'', x.is_test)');
    EXECUTE def;
  END IF;
END $$;

-- 5. The door that marks or unmarks a batch: a System Admin with a step-up, a reason, an audit row. It changes this flag and nothing else (no version bump, so an
-- open review of the batch is not disturbed).
CREATE OR REPLACE FUNCTION admin_import_batch_set_test(p_batch uuid, p_test boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE who record; b public.import_batches%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO who FROM public.data_reset_require_admin(true);
  IF p_test IS NULL THEN PERFORM public.data_reset_err(422, 'validation_failed', 'is_test is true or false'); END IF;
  IF why IS NULL OR char_length(why) < 3 THEN PERFORM public.data_reset_err(422, 'validation_failed', 'A reason of at least 3 characters is required.'); END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.data_reset_err(404, 'not_found', 'No such import batch.'); END IF;
  IF b.is_test IS DISTINCT FROM p_test THEN
    UPDATE public.import_batches SET is_test = p_test WHERE id = b.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('import_batch_mark_test', 'import_batch', b.id::text, jsonb_build_object('is_test', b.is_test), jsonb_build_object('is_test', p_test, 'file_name', b.file_name), left(why, 2000), who.actor);
  END IF;
  RETURN jsonb_build_object('id', b.id, 'file_name', b.file_name, 'is_test', p_test);
END $$;

-- 6. Owners and rights (as 0370 gave the family).
DO $$
DECLARE f text := 'admin_import_batch_set_test(uuid,boolean,text)';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_test_batches_applied', 'workflow', NULL,
        jsonb_build_object('column', 'import_batches.is_test', 'narrow_key', 'test_data', 'door', 'admin_import_batch_set_test(batch, is_test, reason)',
                           'binding', 'scope.narrow inside scope_hash and approved_scope_hash; the scope is immutable'),
        'Narrowing the project data reset to test or demo data (migration 4037, gap DAY1-33).');
