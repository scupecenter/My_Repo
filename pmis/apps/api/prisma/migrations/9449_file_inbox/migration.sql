-- 9449 (data intake DI-7, contract 0.15.9449): the file inbox. A spreadsheet is read by the free layout reader (DI-6), each table is classified by rules (which kind of names it holds:
-- sites, contractors or people) and the names go to the review queue of DI-3, where a reviewer accepts them with one click. Nothing is linked here and nothing is accepted by itself.
-- The rules are a setting, imports.inbox = {enabled, min_score, rules: [{kind, words}]}, changed in Settings > Imports by System Admin (settings edit for all regions, a reason, If-Match, audited).
-- Who may use the inbox: the people of the review queue (templates edit for all regions, checked in intake_stage). No new permission key; the rights are only read.

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.inbox', '{"enabled": true, "min_score": 2, "rules": [{"kind": "site", "words": ["site", "site id", "site code", "site name", "موقع", "كود الموقع", "اسم الموقع"]}, {"kind": "contractor", "words": ["contractor", "vendor", "subcontractor", "supplier", "مقاول", "مورد", "المقاول"]}, {"kind": "user", "words": ["engineer", "assignee", "owner", "responsible", "technician", "مهندس", "مسؤول", "فني"]}]}'::jsonb,
        'DI-7 (9449): rules of the file inbox. Changed only through admin_set_imports_inbox.', now())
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

CREATE OR REPLACE FUNCTION imports_inbox_default() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT '{"enabled": true, "min_score": 2, "rules": [{"kind": "site", "words": ["site", "site id", "site code", "site name", "موقع", "كود الموقع", "اسم الموقع"]}, {"kind": "contractor", "words": ["contractor", "vendor", "subcontractor", "supplier", "مقاول", "مورد", "المقاول"]}, {"kind": "user", "words": ["engineer", "assignee", "owner", "responsible", "technician", "مهندس", "مسؤول", "فني"]}]}'::jsonb
$$;

-- The valid setting, or the default when the stored value is not of the right shape.
CREATE OR REPLACE FUNCTION imports_inbox_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; r jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.inbox';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR jsonb_typeof(v -> 'enabled') <> 'boolean' OR jsonb_typeof(v -> 'min_score') <> 'number'
     OR jsonb_typeof(v -> 'rules') <> 'array' THEN RETURN public.imports_inbox_default(); END IF;
  FOR r IN SELECT x FROM jsonb_array_elements(v -> 'rules') x LOOP
    IF jsonb_typeof(r) <> 'object' OR (r ->> 'kind') NOT IN ('site', 'contractor', 'user') OR jsonb_typeof(r -> 'words') <> 'array' THEN RETURN public.imports_inbox_default(); END IF;
  END LOOP;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION imports_inbox_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.imports_inbox_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.inbox';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'min_score', c -> 'min_score', 'rules', c -> 'rules', 'defaults', public.imports_inbox_default(),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('imports.inbox'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_inbox(p_enabled boolean, p_min_score integer, p_rules jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb; r jsonb; w jsonb; n int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;   -- like imports.merge (9342): the inbox rules decide where uploads go
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF p_min_score IS NULL OR p_min_score NOT BETWEEN 1 AND 10 THEN errs := errs || public.reg_err_item('/min_score', 'invalid', 'A whole number from 1 to 10.'); END IF;
  IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) NOT BETWEEN 1 AND 20 THEN
    errs := errs || public.reg_err_item('/rules', 'invalid', '1 to 20 rules.');
  ELSE
    FOR r IN SELECT x FROM jsonb_array_elements(p_rules) x LOOP
      n := n + 1;
      IF jsonb_typeof(r) <> 'object' OR (r ->> 'kind') IS NULL OR (r ->> 'kind') NOT IN ('site', 'contractor', 'user') THEN
        errs := errs || public.reg_err_item('/rules/' || (n - 1) || '/kind', 'invalid', 'site, contractor or user.');
      ELSIF jsonb_typeof(r -> 'words') <> 'array' OR jsonb_array_length(r -> 'words') NOT BETWEEN 1 AND 50 THEN
        errs := errs || public.reg_err_item('/rules/' || (n - 1) || '/words', 'invalid', '1 to 50 header words.');
      ELSE
        FOR w IN SELECT x FROM jsonb_array_elements(r -> 'words') x LOOP
          IF jsonb_typeof(w) <> 'string' OR char_length(btrim(w #>> '{}')) NOT BETWEEN 1 AND 60 THEN
            errs := errs || public.reg_err_item('/rules/' || (n - 1) || '/words', 'invalid', 'Each word is 1 to 60 characters.'); EXIT;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.inbox', public.imports_inbox_default(), 'DI-7 (9449): rules of the file inbox.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.inbox' FOR UPDATE;
  cur := public.imports_inbox_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'min_score', p_min_score, 'rules', p_rules), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'imports.inbox';
  res := public.imports_inbox_json();
  PERFORM public.log_audit_write('imports_inbox_update', 'setting', 'imports.inbox', jsonb_build_object('enabled', cur -> 'enabled', 'min_score', cur -> 'min_score', 'rules', cur -> 'rules'),
    jsonb_build_object('enabled', res -> 'enabled', 'min_score', res -> 'min_score', 'rules', res -> 'rules'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_inbox_default()', 'imports_inbox_cfg()', 'imports_inbox_json()', 'admin_set_imports_inbox(boolean,integer,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION imports_inbox_json(), admin_set_imports_inbox(boolean,integer,jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
