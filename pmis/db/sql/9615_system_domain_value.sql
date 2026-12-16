-- 9615_system_domain_value (contract 0.15.9615): the domain of this installation as a setting of the Settings > Data > System values screen.
-- Mirror: apps/api/prisma/migrations/9615_system_domain_value/migration.sql (kept identical).
--
-- A new group `system` with one key, `system.domain`: the domain of this installation (for example example.com). Empty (the default) means the
-- address the browser used; the API problem-type base and the maintenance answer read it and fall back to the request host, then to a neutral
-- placeholder that never resolves. Nothing in the code carries a company domain any more.
-- Adds one row to system_values_catalogue() and nothing else to the catalogue. The function is patched in place from its own live body (the rows
-- already there, including those of other groups, stay as they are) and is skipped when the group is already in it. Same owner and grants
-- (CREATE OR REPLACE keeps them). No table, no RLS change, no role, no permission key, no grant.
-- The guarded writer (admin_save_system_values) gains the kind `string`: a text value of at most `max` characters, and, when the catalogue row
-- carries a `pattern`, one that matches it (an empty value is unset and skips the pattern). The reader (system_values_json) and the writer are
-- otherwise the generic ones: a change needs admin.settings edit for all regions, a reason and If-Match, and writes one audit row.
--   system.domain  string, at most 253 characters, default '' (unset); a domain name when set.

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "system"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "system", "key": "system.domain", "kind": "string", "max": 253, "default": "", "pattern": "^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$"}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION admin_save_system_values(p_group text, p_values jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; k text; c jsonb; x jsonb; i int; before jsonb := '{}'::jsonb; after jsonb := '{}'::jsonb; prev jsonb; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.system_values_json(p_group);
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' OR p_values = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/values', 'invalid', 'An object with at least one key.') || '[]'::jsonb));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    SELECT e INTO c FROM jsonb_array_elements(cur -> 'items') e WHERE e ->> 'key' = k;
    IF c IS NULL THEN
      errs := errs || public.reg_err_item('/values/' || k, 'unknown_key', 'Not a key of this group.');
      CONTINUE;
    END IF;
    x := p_values -> k;
    IF c ->> 'kind' = 'int' THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::numeric NOT BETWEEN (c ->> 'min')::numeric AND (c ->> 'max')::numeric THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A whole number from ' || (c ->> 'min') || ' to ' || (c ->> 'max') || '.');
      END IF;
    ELSIF c ->> 'kind' = 'int_list' THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN (c ->> 'min_items')::int AND (c ->> 'max_items')::int THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A list of ' || (c ->> 'min_items') || ' to ' || (c ->> 'max_items') || ' whole numbers.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'number' OR ((x -> i) #>> '{}') !~ '^[0-9]+$' OR ((x -> i) #>> '{}')::numeric NOT BETWEEN (c ->> 'min')::numeric AND (c ->> 'max')::numeric THEN
            errs := errs || public.reg_err_item('/values/' || k || '/' || i, 'invalid', 'A whole number from ' || (c ->> 'min') || ' to ' || (c ->> 'max') || '.');
          END IF;
        END LOOP;
      END IF;
    ELSIF c ->> 'kind' = 'bool' THEN
      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'true or false.'); END IF;
    ELSIF c ->> 'kind' = 'string' THEN
      IF jsonb_typeof(x) <> 'string' OR char_length(x #>> '{}') > (c ->> 'max')::int THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A text value, at most ' || (c ->> 'max') || ' characters.');
      ELSIF (c ->> 'pattern') IS NOT NULL AND (x #>> '{}') <> '' AND (x #>> '{}') !~ (c ->> 'pattern') THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'Does not match the required format.');
      END IF;
    ELSE
      errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'Not editable here.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    SELECT e INTO c FROM jsonb_array_elements(cur -> 'items') e WHERE e ->> 'key' = k;
    prev := c -> 'value';
    before := before || jsonb_build_object(k, prev);
    after := after || jsonb_build_object(k, p_values -> k);
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES (k, p_values -> k, 'SETTINGS-GAP: edited in Settings > System values.', public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  END LOOP;
  PERFORM public.log_audit_write('system_values_update', 'setting', p_group, before, after, btrim(p_reason));
  RETURN public.system_values_json(p_group);
END
$$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.admin_save_system_values(text, jsonb, text, integer) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_save_system_values(text, jsonb, text, integer) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_save_system_values(text, jsonb, text, integer) TO pmis_app';
  END IF;
END $$;
