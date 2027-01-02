-- 10032 (data intake DI-7, contract 0.15.10032, M5-4): the file inbox. A spreadsheet file whose layout is not ours is read by the free-layout
-- reader (DI-6, readFreeLayout), its tables are classified by the rules of this setting, and the names of the site, contractor and user tables are
-- put in the review queue of DI-3 (intake_stage); a plan is shown first and nothing is stored until it is confirmed. Depends on 0930 (alias_norm),
-- 0931 (imports.match) and 1629 (intake_stage, intake_queue, intake_decide).
--
-- The setting `imports.inbox` is {enabled, min_score, max_file_mb, max_tables, max_rows, rules} (defaults false, 2, 5, 20, 5000, five rules below).
-- Changed only through admin_set_imports_inbox (System Admin or an all-regions delegate of settings edit, a reason, If-Match, audited), read by every
-- signed-in user. No table, no permission change.
--
-- A rule is {kind, words}: the words a header must carry for a table to be that kind, in English and Arabic. A table scores per column: an exact
-- header word is 3, a header that contains a word is 2 (the best word per column only). The kind with the highest score wins; a tie is decided by
-- the fixed order site, contractor, user, demand, project (R5-18 + P5-3). A table below min_score is skipped (below_min_score); a table no rule
-- matches is skipped (no_rule_matched); a table with no name column or no names is skipped (no_name_column / no_values). The name column is the
-- text column with the most filled values. Names are de-duplicated across the tables of one file before display (per kind, first occurrence wins).
--
-- Safety limits (R5-19): the largest file (max_file_mb, 1 to 5 MB; the upload transport itself refuses above 5 MB), the most tables per file
-- (max_tables, 1 to 20) and the most rows per table (max_rows, 100 to 10000) are all visible settings, not hidden constants. Only .xlsx files are
-- accepted (guardXlsx: no macros, no embedded objects, no external links, no zip bomb).
--
-- Demand and project tables are classified and shown in the plan, but their names are NOT staged: demand intake (PMO-02) is not built yet, so
-- there is no queue for them. Their plan row says so. When demand intake lands, its staging takes the demand tables of the plan.
-- Email is not an inbox source in this build: a mailbox needs a separate security review (D5-13, deferred to a later stage).
--
-- When the inbox stores names it writes one audit row: action `inbox_stored`, entity `import`, entity id the file name, reason
-- `inbox stored N names from file X` (the file name only, no content) (R5-21). The per-kind staging itself is audited by intake_stage.

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

-- The default rules. Arabic words are first-class: a header in Arabic matches the same as one in English, after heading normalisation
-- (diacritics and spaces stripped before matching, R5-20).
CREATE OR REPLACE FUNCTION imports_inbox_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled": false, "min_score": 2, "max_file_mb": 5, "max_tables": 20, "max_rows": 5000, "rules": [
    {"kind": "site", "words": ["site", "site id", "site name", "الموقع", "اسم الموقع", "رمز الموقع"]},
    {"kind": "contractor", "words": ["contractor", "contractor name", "المقاول", "اسم المقاول", "الشركة"]},
    {"kind": "user", "words": ["user", "person", "employee", "email", "المستخدم", "الموظف", "اسم الموظف", "البريد"]},
    {"kind": "demand", "words": ["demand", "demand name", "الطلب", "اسم الطلب"]},
    {"kind": "project", "words": ["project", "project name", "المشروع", "اسم المشروع"]}
  ]}'::jsonb
$$;

-- True when a value has the shape of the inbox setting (ranges: min_score 1-10, max_file_mb 1-5, max_tables 1-20, max_rows 100-10000,
-- rules 1-20, one rule per kind, each word 1-80 characters). A wrong value reads as the defaults, never as an error.
CREATE OR REPLACE FUNCTION imports_inbox_valid(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; w text; i int; kinds text[];
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'enabled') <> 'boolean' THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'min_score') <> 'number' OR (v ->> 'min_score')::numeric <> floor((v ->> 'min_score')::numeric)
     OR (v ->> 'min_score')::int NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'max_file_mb') <> 'number' OR (v ->> 'max_file_mb')::numeric <> floor((v ->> 'max_file_mb')::numeric)
     OR (v ->> 'max_file_mb')::int NOT BETWEEN 1 AND 5 THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'max_tables') <> 'number' OR (v ->> 'max_tables')::numeric <> floor((v ->> 'max_tables')::numeric)
     OR (v ->> 'max_tables')::int NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'max_rows') <> 'number' OR (v ->> 'max_rows')::numeric <> floor((v ->> 'max_rows')::numeric)
     OR (v ->> 'max_rows')::int NOT BETWEEN 100 AND 10000 THEN RETURN false; END IF;
  IF jsonb_typeof(v -> 'rules') <> 'array' OR jsonb_array_length(v -> 'rules') NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
  SELECT array_agg(r2 ->> 'kind') INTO kinds FROM jsonb_array_elements(v -> 'rules') r2;
  IF array_length(kinds, 1) <> (SELECT count(DISTINCT k) FROM unnest(kinds) k) THEN RETURN false; END IF;
  FOR i IN 0 .. jsonb_array_length(v -> 'rules') - 1 LOOP
    r := v -> 'rules' -> i;
    IF jsonb_typeof(r) <> 'object' OR NOT ((r ->> 'kind') IN ('site', 'contractor', 'user', 'demand', 'project')) THEN RETURN false; END IF;
    IF jsonb_typeof(r -> 'words') <> 'array' OR jsonb_array_length(r -> 'words') NOT BETWEEN 1 AND 50 THEN RETURN false; END IF;
    FOR w IN SELECT * FROM jsonb_array_elements_text(r -> 'words') LOOP
      IF btrim(w) = '' OR char_length(btrim(w)) > 80 THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.inbox', public.imports_inbox_defaults(),
        'DI-7 (10032): the file inbox rules and limits. Changed only through admin_set_imports_inbox.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_imports_inbox ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_inbox_update ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_inbox_delete ON settings;
CREATE TRIGGER b_settings_imports_inbox BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.inbox') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_inbox_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.inbox' OR NEW.key = 'imports.inbox') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_inbox_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.inbox') EXECUTE FUNCTION settings_guarded_keys();

-- The inbox setting in force; a missing or wrong value reads as the defaults.
CREATE OR REPLACE FUNCTION imports_inbox_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.inbox';
  IF public.imports_inbox_valid(v) THEN RETURN v; END IF;
  RETURN public.imports_inbox_defaults();
END $$;

CREATE OR REPLACE FUNCTION imports_inbox_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.imports_inbox_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.inbox';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'min_score', c -> 'min_score', 'max_file_mb', c -> 'max_file_mb',
    'max_tables', c -> 'max_tables', 'max_rows', c -> 'max_rows', 'rules', c -> 'rules',
    'defaults', public.imports_inbox_defaults(),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('imports.inbox'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_inbox(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb; i int; r jsonb; w text; kinds text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/rules', 'invalid', 'The inbox setting is an object with rules.'))));
  END IF;
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'On or off.'); END IF;
  IF jsonb_typeof(p_value -> 'min_score') <> 'number' OR (p_value ->> 'min_score')::numeric <> floor((p_value ->> 'min_score')::numeric)
     OR (p_value ->> 'min_score')::int NOT BETWEEN 1 AND 10 THEN errs := errs || public.reg_err_item('/min_score', 'invalid', 'A whole number from 1 to 10.'); END IF;
  IF jsonb_typeof(p_value -> 'max_file_mb') <> 'number' OR (p_value ->> 'max_file_mb')::numeric <> floor((p_value ->> 'max_file_mb')::numeric)
     OR (p_value ->> 'max_file_mb')::int NOT BETWEEN 1 AND 5 THEN errs := errs || public.reg_err_item('/max_file_mb', 'invalid', 'A whole number from 1 to 5 MB.'); END IF;
  IF jsonb_typeof(p_value -> 'max_tables') <> 'number' OR (p_value ->> 'max_tables')::numeric <> floor((p_value ->> 'max_tables')::numeric)
     OR (p_value ->> 'max_tables')::int NOT BETWEEN 1 AND 20 THEN errs := errs || public.reg_err_item('/max_tables', 'invalid', 'A whole number from 1 to 20.'); END IF;
  IF jsonb_typeof(p_value -> 'max_rows') <> 'number' OR (p_value ->> 'max_rows')::numeric <> floor((p_value ->> 'max_rows')::numeric)
     OR (p_value ->> 'max_rows')::int NOT BETWEEN 100 AND 10000 THEN errs := errs || public.reg_err_item('/max_rows', 'invalid', 'A whole number from 100 to 10000.'); END IF;
  IF jsonb_typeof(p_value -> 'rules') <> 'array' OR jsonb_array_length(p_value -> 'rules') NOT BETWEEN 1 AND 20 THEN
    errs := errs || public.reg_err_item('/rules', 'invalid', '1 to 20 rules.');
  ELSE
    SELECT array_agg(r2 ->> 'kind') INTO kinds FROM jsonb_array_elements(p_value -> 'rules') r2;
    IF array_length(kinds, 1) <> (SELECT count(DISTINCT k) FROM unnest(kinds) k) THEN
      errs := errs || public.reg_err_item('/rules', 'invalid', 'One rule per kind.');
    END IF;
    FOR i IN 0 .. jsonb_array_length(p_value -> 'rules') - 1 LOOP
      r := p_value -> 'rules' -> i;
      IF jsonb_typeof(r) <> 'object' OR NOT ((r ->> 'kind') IN ('site', 'contractor', 'user', 'demand', 'project')) THEN
        errs := errs || public.reg_err_item('/rules/' || i || '/kind', 'invalid', 'kind is site, contractor, user, demand or project.');
      ELSIF jsonb_typeof(r -> 'words') <> 'array' OR jsonb_array_length(r -> 'words') NOT BETWEEN 1 AND 50 THEN
        errs := errs || public.reg_err_item('/rules/' || i || '/words', 'invalid', '1 to 50 words per rule.');
      ELSE
        FOR w IN SELECT * FROM jsonb_array_elements_text(r -> 'words') LOOP
          IF btrim(w) = '' OR char_length(btrim(w)) > 80 THEN
            errs := errs || public.reg_err_item('/rules/' || i || '/words', 'invalid', 'Each word is 1 to 80 characters.');
            EXIT;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.inbox', public.imports_inbox_defaults(), 'DI-7 (10032): the file inbox rules and limits.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.inbox' FOR UPDATE;
  cur := public.imports_inbox_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'imports.inbox';
  res := public.imports_inbox_json();
  PERFORM public.log_audit_write('imports_inbox_update', 'setting', 'imports.inbox', cur, res, btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_inbox_defaults()', 'imports_inbox_valid(jsonb)', 'imports_inbox_cfg()', 'imports_inbox_json()',
    'admin_set_imports_inbox(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION imports_inbox_json() TO sham_app;
    GRANT EXECUTE ON FUNCTION admin_set_imports_inbox(jsonb, text, integer) TO sham_app;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('file_inbox_applied', 'migration', '202701021437_file_inbox',
  jsonb_build_object('setting', 'imports.inbox', 'enabled', false, 'min_score', 2, 'max_file_mb', 5, 'max_tables', 20, 'max_rows', 5000),
  'Migration 10032: file inbox DI-7 (M5-4).');
