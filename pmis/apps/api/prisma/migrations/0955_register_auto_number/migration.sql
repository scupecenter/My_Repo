-- 0955_register_auto_number: an auto-number column type for registers (decision 5 item 2, owner approval 2026-11-29), set in Settings > Register columns.
-- Mirror: db/sql/954_register_auto_number.sql (kept identical to prisma/migrations/0955_register_auto_number/migration.sql).
--
--   A column of type `auto_number` is stored as a text column (derived, so it is read-only for people) with options {"format": "auto_number", "prefix", "pad", "yearly", "start"}.
--   A new record without a value gets prefix + [year-] + the next number, padded: the highest number already used with the same head, plus one (at least `start`).
--   One advisory lock per register and column serialises the insert. A record that already carries a value (a new version of a record, an import that names it) keeps it.
--   `yearly` restarts the count in each calendar year (the year is part of the head). Settings: prefix (up to 12 of letters, digits and _ . / -), pad 1 to 10, yearly, start.
--   Additive: no new table, no counter row, no permission or grant change. admin_reg_field_save is wrapped (the 0095 body is renamed, not edited) the way 0095 wrapped tpl_columns.
--   An auto-number column keeps its type (like a computed one) and is never required.

CREATE OR REPLACE FUNCTION rcol_eff_type(p_type text, p_options jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_type = 'number' AND jsonb_typeof(p_options) = 'object' AND p_options ? 'formula' THEN 'computed'
    WHEN p_type = 'list_code' THEN CASE WHEN coalesce((p_options ->> 'multiple')::boolean, false) THEN 'multi_list' ELSE 'list' END
    WHEN p_type = 'external_team' THEN 'external_party'
    WHEN p_type = 'file' THEN 'document'
    WHEN p_type = 'text' AND jsonb_typeof(p_options) = 'object' AND p_options ->> 'format' IN ('long_text', 'email', 'phone', 'link', 'datetime', 'auto_number') THEN p_options ->> 'format'
    WHEN p_type = 'number' AND jsonb_typeof(p_options) = 'object' AND p_options ->> 'format' IN ('currency', 'percentage') THEN p_options ->> 'format'
    WHEN p_type = 'multi_site' AND jsonb_typeof(p_options) = 'object' AND p_options ->> 'format' = 'single' THEN 'site'
    ELSE p_type END
$$;

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'version', f.version)
    || CASE WHEN f.field_type = 'text' AND jsonb_typeof(f.options) = 'object' AND f.options ->> 'format' = 'auto_number'
            THEN jsonb_build_object('auto_number', f.options - 'format') ELSE '{}'::jsonb END
$$;

-- The next value of an auto-number column of a register, for the year of today.
CREATE OR REPLACE FUNCTION reg_autonum_next(p_register text, p_code text, p_opts jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE head text; pad int; n bigint;
BEGIN
  head := coalesce(p_opts ->> 'prefix', '') || CASE WHEN coalesce((p_opts ->> 'yearly')::boolean, false) THEN extract(year FROM current_date)::int::text || '-' ELSE '' END;
  pad := coalesce((p_opts ->> 'pad')::int, 4);
  PERFORM pg_advisory_xact_lock(hashtext('autonum:' || p_register || ':' || p_code));
  SELECT coalesce(max(substr(r.data ->> p_code, length(head) + 1)::bigint), 0) + 1 INTO n
    FROM public.register_records r
   WHERE r.register_key = p_register AND left(r.data ->> p_code, length(head)) = head AND substr(r.data ->> p_code, length(head) + 1) ~ '^[0-9]{1,15}$';
  n := greatest(n, coalesce((p_opts ->> 'start')::bigint, 1));
  RETURN head || lpad(n::text, pad, '0');
END $$;

CREATE OR REPLACE FUNCTION reg_autonum_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record;
BEGIN
  FOR f IN SELECT x.code, x.options FROM public.register_fields x
           WHERE x.register_key = NEW.register_key AND x.is_active AND x.field_type = 'text' AND jsonb_typeof(x.options) = 'object' AND x.options ->> 'format' = 'auto_number'
           ORDER BY x.code COLLATE "C" LOOP
    IF NOT public.rcol_present(NEW.data -> f.code) THEN
      NEW.data := jsonb_set(NEW.data, ARRAY[f.code], to_jsonb(public.reg_autonum_next(NEW.register_key, f.code, f.options)));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS register_records_autonum ON register_records;
CREATE TRIGGER register_records_autonum BEFORE INSERT ON register_records FOR EACH ROW EXECUTE FUNCTION reg_autonum_apply();

CREATE OR REPLACE FUNCTION rcol_check_autonum(p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  IF p_cfg IS NULL THEN p_cfg := '{}'::jsonb; END IF;
  IF jsonb_typeof(p_cfg) <> 'object' THEN PERFORM public.rcol_err('/auto_number', 'invalid', 'An object with prefix, pad, yearly and start.'); END IF;
  FOR k IN SELECT jsonb_object_keys(p_cfg) LOOP
    IF k NOT IN ('prefix', 'pad', 'yearly', 'start') THEN PERFORM public.rcol_err('/auto_number/' || k, 'unknown_field', 'This key cannot be set.'); END IF;
  END LOOP;
  IF p_cfg ? 'prefix' AND (jsonb_typeof(p_cfg -> 'prefix') <> 'string' OR p_cfg ->> 'prefix' !~ '^[A-Za-z0-9_./-]{0,12}$') THEN
    PERFORM public.rcol_err('/auto_number/prefix', 'invalid', 'Up to 12 letters, digits and _ . / -.');
  END IF;
  IF p_cfg ? 'pad' AND (jsonb_typeof(p_cfg -> 'pad') <> 'number' OR (p_cfg ->> 'pad')::numeric NOT IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 10)) THEN
    PERFORM public.rcol_err('/auto_number/pad', 'invalid', 'A whole number from 1 to 10.');
  END IF;
  IF p_cfg ? 'yearly' AND jsonb_typeof(p_cfg -> 'yearly') <> 'boolean' THEN PERFORM public.rcol_err('/auto_number/yearly', 'invalid', 'true or false.'); END IF;
  IF p_cfg ? 'start' AND (jsonb_typeof(p_cfg -> 'start') <> 'number' OR (p_cfg ->> 'start')::numeric <> trunc((p_cfg ->> 'start')::numeric) OR (p_cfg ->> 'start')::numeric NOT BETWEEN 1 AND 999999999) THEN
    PERFORM public.rcol_err('/auto_number/start', 'invalid', 'A whole number from 1 to 999999999.');
  END IF;
  RETURN jsonb_build_object('format', 'auto_number', 'prefix', coalesce(p_cfg ->> 'prefix', ''), 'pad', coalesce((p_cfg ->> 'pad')::int, 4),
                            'yearly', coalesce((p_cfg ->> 'yearly')::boolean, false), 'start', coalesce((p_cfg ->> 'start')::bigint, 1));
END $$;

-- The 0095 door keeps its body under a new name; the wrapper handles the auto_number type and key, and hands everything else on unchanged.
ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_core;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; new_f public.register_fields%ROWTYPE; from_t text; opts jsonb; core jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (p_patch ? 'auto_number' OR p_patch ->> 'field_type' = 'auto_number'
     OR (NOT p_create AND p_register IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_code
                                                              AND public.rcol_eff_type(x.field_type, x.options) = 'auto_number' AND p_patch ? 'field_type'))) THEN
    RETURN public.admin_reg_field_save_core(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF coalesce((p_patch ->> 'required')::boolean, false) THEN PERFORM public.rcol_err('/required', 'invalid', 'An auto-number column is filled by the system and is never required.'); END IF;
  core := p_patch - 'auto_number';
  IF p_create THEN
    IF p_patch ->> 'field_type' IS DISTINCT FROM 'auto_number' THEN PERFORM public.rcol_err('/auto_number', 'invalid', 'Only an auto-number column has this setting.'); END IF;
    opts := public.rcol_check_autonum(p_patch -> 'auto_number');
    core := jsonb_build_object('in_template', false) || (core || jsonb_build_object('field_type', 'text'));
    res := public.admin_reg_field_save_core(p_register, p_code, true, core, p_reason, NULL, false);
    UPDATE public.register_fields x SET options = opts, derived = true WHERE x.register_key = p_register AND x.code = p_code;
    RETURN res;
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  from_t := public.rcol_eff_type(old_f.field_type, old_f.options);
  IF p_patch ->> 'field_type' = 'auto_number' AND from_t <> 'auto_number' OR (p_patch ? 'field_type' AND from_t = 'auto_number' AND p_patch ->> 'field_type' <> 'auto_number') THEN
    PERFORM public.rcol_err('/field_type', 'not_convertible', 'An auto-number column keeps its type: add a new column instead.');
  END IF;
  IF p_patch ? 'auto_number' AND from_t <> 'auto_number' THEN PERFORM public.rcol_err('/auto_number', 'invalid', 'Only an auto-number column has this setting.'); END IF;
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  core := core - 'field_type';
  IF p_patch ? 'auto_number' THEN
    opts := public.rcol_check_autonum(old_f.options - 'format' || (p_patch -> 'auto_number'));
    UPDATE public.register_fields x SET options = opts, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO new_f;
    PERFORM public.log_audit_write('register_field_update', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(new_f), p_reason);
    IF core = '{}'::jsonb THEN RETURN jsonb_build_object('code', new_f.code, 'version', new_f.version, 'converted', 0, 'records_missing_value', NULL); END IF;
    RETURN public.admin_reg_field_save_core(p_register, p_code, false, core, p_reason, new_f.version, false);
  END IF;
  RETURN public.admin_reg_field_save_core(p_register, p_code, false, core, p_reason, p_version, false);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_autonum_next(text,text,jsonb)', 'reg_autonum_apply()', 'rcol_check_autonum(jsonb)', 'admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean) TO pmis_app';
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_core(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
