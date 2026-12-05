-- 8071_column_hide_reason (DAY1-50 protected columns, phase 2, contract 0.15.8071): hide a register column with a recorded reason.
--
-- A hidden column leaves the lists, the filters, the template and the export, and keeps every value it ever held (nothing is deleted
-- and nothing is rewritten). Who hid it, when and why is stored on the column, so the columns screen can show it and the admin who
-- restores the column sees the first reason. The four visibility switches the column had are kept and put back on restore.
--
-- New: register_fields.hidden_reason, hidden_at, hidden_by, hidden_prev (nullable; no default, so existing rows are untouched).
-- New doors (SECURITY DEFINER, owner pmis_definer, the same System Admin or fields.edit check as the other column doors):
--   admin_reg_field_hide       hide with a reason (a protected column can be hidden: its deletion stays refused)
--   admin_reg_field_unhide     show again, with a reason, the switches put back as they were
--   admin_reg_field_lifecycle  the hide state of the columns of one register (read-only, keyed by column code)
-- Both writers go through admin_reg_field_save, so every existing rule, the version check and the audit of a column change apply
-- unchanged; each also writes its own audit row (register_field_hide, register_field_unhide) with the reason.
-- A trigger clears the hide record when a visibility switch is turned back on through any other path, so the record never goes stale.
-- No new table, no grant on a table, no role, no row-level rule, no permission key. The existing functions are not replaced.
-- Mirror: db/sql/8071_column_hide_reason.sql (kept byte-identical).

ALTER TABLE register_fields
  ADD COLUMN hidden_reason text,
  ADD COLUMN hidden_at timestamptz,
  ADD COLUMN hidden_by uuid,
  ADD COLUMN hidden_prev jsonb;
COMMENT ON COLUMN register_fields.hidden_reason IS '8071 (DAY1-50): why the column was hidden (admin_reg_field_hide); NULL while the column is shown.';
COMMENT ON COLUMN register_fields.hidden_at IS '8071 (DAY1-50): when the column was hidden; NULL while the column is shown.';
COMMENT ON COLUMN register_fields.hidden_by IS '8071 (DAY1-50): the user who hid the column.';
COMMENT ON COLUMN register_fields.hidden_prev IS '8071 (DAY1-50): the four visibility switches (in_list, in_filter, in_template, in_export) before the hide, put back on restore.';

CREATE OR REPLACE FUNCTION reg_field_hidden_clear() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.hidden_at IS NOT NULL AND (NEW.in_list OR NEW.in_filter OR NEW.in_export) THEN
    NEW.hidden_reason := NULL; NEW.hidden_at := NULL; NEW.hidden_by := NULL; NEW.hidden_prev := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER register_fields_hidden_clear BEFORE UPDATE OF in_list, in_filter, in_export ON register_fields
  FOR EACH ROW EXECUTE FUNCTION reg_field_hidden_clear();

CREATE OR REPLACE FUNCTION admin_reg_field_hide(p_register text, p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; prev jsonb; kept boolean := false;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF NOT f.is_active THEN PERFORM public.rcol_err('/code', 'inactive', 'A deactivated column is already out of use. Reactivate it first if you want to hide it instead.'); END IF;
  IF f.hidden_at IS NOT NULL THEN PERFORM public.rcol_err('/code', 'already_hidden', 'The column is already hidden.'); END IF;
  prev := jsonb_build_object('in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template, 'in_export', f.in_export);
  BEGIN
    PERFORM public.admin_reg_field_save(p_register, p_code, false,
      jsonb_build_object('in_list', false, 'in_filter', false, 'in_template', false, 'in_export', false), p_reason, f.version, false);
  EXCEPTION WHEN OTHERS THEN
    -- a natural key of the template stays in the template (the column door says so); the other three switches still go
    PERFORM public.admin_reg_field_save(p_register, p_code, false,
      jsonb_build_object('in_list', false, 'in_filter', false, 'in_export', false), p_reason, f.version, false);
    kept := true;
  END;
  UPDATE public.register_fields SET hidden_reason = btrim(p_reason), hidden_at = now(), hidden_by = public.app_actor(), hidden_prev = prev, version = version + 1
   WHERE register_key = p_register AND code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_hide', 'register_field', p_register || ':' || p_code, NULL,
    public.rcol_json(f) || jsonb_build_object('hidden_reason', f.hidden_reason, 'kept_in_template', kept, 'records_with_value', (public.reg_field_usage(p_register, p_code) ->> 'records_with_value')::int), p_reason);
  RETURN jsonb_build_object('code', p_code, 'version', f.version, 'hidden', true, 'kept_in_template', kept,
    'detail', 'The column is hidden from lists, filters, templates and exports. Every value it holds is kept. You can show it again.');
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_unhide(p_register text, p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; prev jsonb; first_reason text; patch jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF f.hidden_at IS NULL THEN PERFORM public.rcol_err('/code', 'not_hidden', 'The column is not hidden.'); END IF;
  prev := coalesce(f.hidden_prev, '{}'::jsonb);
  first_reason := f.hidden_reason;
  patch := jsonb_build_object('in_list', coalesce((prev ->> 'in_list')::boolean, true), 'in_filter', coalesce((prev ->> 'in_filter')::boolean, true),
    'in_template', coalesce((prev ->> 'in_template')::boolean, true), 'in_export', coalesce((prev ->> 'in_export')::boolean, true));
  -- a column that had every switch off before the hide comes back with the list switch on, so that it is visible
  IF NOT ((patch ->> 'in_list')::boolean OR (patch ->> 'in_filter')::boolean OR (patch ->> 'in_export')::boolean) THEN patch := patch || jsonb_build_object('in_list', true); END IF;
  PERFORM public.admin_reg_field_save(p_register, p_code, false, patch, p_reason, f.version, false);
  UPDATE public.register_fields SET hidden_reason = NULL, hidden_at = NULL, hidden_by = NULL, hidden_prev = NULL, version = version + 1
   WHERE register_key = p_register AND code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_unhide', 'register_field', p_register || ':' || p_code, jsonb_build_object('hidden_reason', first_reason), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', p_code, 'version', f.version, 'hidden', false);
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_lifecycle(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.rcol_need_register(p_register);
  RETURN coalesce((SELECT jsonb_object_agg(f.code, jsonb_build_object('hidden_reason', f.hidden_reason, 'hidden_at', f.hidden_at, 'hidden_by', f.hidden_by))
                     FROM public.register_fields f WHERE f.register_key = p_register AND f.hidden_at IS NOT NULL), '{}'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_reg_field_hide(text,text,text,integer)', 'admin_reg_field_unhide(text,text,text,integer)', 'admin_reg_field_lifecycle(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
