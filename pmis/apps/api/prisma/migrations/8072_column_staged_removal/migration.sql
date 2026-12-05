-- 8072_column_staged_removal (DAY1-50 protected columns, phase 3, contract 0.15.8072): staged, safe removal of a register column.
--
-- A deactivated column can be scheduled for removal with a reason and a grace period (14 days by default, 1 to 90). While the removal
-- is pending it can be cancelled. When the grace period has passed and nothing depends on the column, the admin finishes the removal:
-- the column is then retired (marked removed, every visibility switch off). Retiring never deletes anything: the values and the
-- records stay exactly as they were, so a removal can always be undone by reactivating the column. Who asked, when and why is stored.
--
-- New: register_fields.removal_reason, removal_requested_at, removal_requested_by, removal_due_at, removed_at, removed_by (nullable).
-- New doors (SECURITY DEFINER, owner pmis_definer, the same System Admin or fields.edit check as the other column doors):
--   admin_reg_field_removal_schedule  start the grace period (the column must be deactivated and not protected)
--   admin_reg_field_removal_cancel    stop a pending removal
--   admin_reg_field_removal_finish    retire the column after the grace period when nothing depends on it
-- Replaced: admin_reg_field_lifecycle (created in 8071 by this track) also returns the removal fields.
-- A trigger clears the hide and removal records when a column is reactivated through any path.
-- No new table, no grant on a table, no role, no row-level rule, no permission key. The shared column functions are not replaced.
-- Mirror: db/sql/8072_column_staged_removal.sql (kept byte-identical).

ALTER TABLE register_fields
  ADD COLUMN removal_reason text,
  ADD COLUMN removal_requested_at timestamptz,
  ADD COLUMN removal_requested_by uuid,
  ADD COLUMN removal_due_at timestamptz,
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid;
COMMENT ON COLUMN register_fields.removal_reason IS '8072 (DAY1-50): why the removal was scheduled; NULL when none.';
COMMENT ON COLUMN register_fields.removal_requested_at IS '8072 (DAY1-50): when the removal was scheduled; NULL when none.';
COMMENT ON COLUMN register_fields.removal_requested_by IS '8072 (DAY1-50): the user who scheduled the removal.';
COMMENT ON COLUMN register_fields.removal_due_at IS '8072 (DAY1-50): the end of the grace period; the removal can be finished from then on.';
COMMENT ON COLUMN register_fields.removed_at IS '8072 (DAY1-50): when the column was retired (removal finished). Values are kept.';
COMMENT ON COLUMN register_fields.removed_by IS '8072 (DAY1-50): the user who finished the removal.';

CREATE OR REPLACE FUNCTION reg_field_reactivate_clear() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.is_active AND NOT OLD.is_active THEN
    NEW.hidden_reason := NULL; NEW.hidden_at := NULL; NEW.hidden_by := NULL; NEW.hidden_prev := NULL;
    NEW.removal_reason := NULL; NEW.removal_requested_at := NULL; NEW.removal_requested_by := NULL; NEW.removal_due_at := NULL;
    NEW.removed_at := NULL; NEW.removed_by := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER register_fields_reactivate_clear BEFORE UPDATE OF is_active ON register_fields
  FOR EACH ROW EXECUTE FUNCTION reg_field_reactivate_clear();

CREATE OR REPLACE FUNCTION admin_reg_field_removal_schedule(p_register text, p_code text, p_reason text, p_grace_days integer DEFAULT 14, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; grace integer := coalesce(p_grace_days, 14);
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  IF grace < 1 OR grace > 90 THEN PERFORM public.rcol_err('/grace_days', 'out_of_range', 'The grace period is 1 to 90 days.'); END IF;
  f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF f.is_system THEN PERFORM public.wf_err('system_field', jsonb_build_object('detail', 'This column is protected and is never removed.', 'reason', f.system_reason)); END IF;
  IF f.is_active THEN PERFORM public.rcol_err('/code', 'still_active', 'Deactivate the column first. A removal starts from a deactivated column.'); END IF;
  IF f.removed_at IS NOT NULL THEN PERFORM public.rcol_err('/code', 'already_removed', 'The removal of this column is already finished.'); END IF;
  IF f.removal_requested_at IS NOT NULL THEN PERFORM public.rcol_err('/code', 'removal_pending', 'A removal is already scheduled for this column.'); END IF;
  UPDATE public.register_fields SET removal_reason = btrim(p_reason), removal_requested_at = now(), removal_requested_by = public.app_actor(),
         removal_due_at = now() + make_interval(days => grace), version = version + 1
   WHERE register_key = p_register AND code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_removal_schedule', 'register_field', p_register || ':' || p_code, NULL,
    jsonb_build_object('removal_reason', f.removal_reason, 'removal_due_at', f.removal_due_at, 'grace_days', grace,
      'records_with_value', (public.reg_field_usage(p_register, p_code) ->> 'records_with_value')::int), p_reason);
  RETURN jsonb_build_object('code', p_code, 'version', f.version, 'state', 'pending', 'removal_due_at', f.removal_due_at,
    'detail', 'The removal is scheduled. Nothing is deleted. You can cancel it until you finish it.');
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_removal_cancel(p_register text, p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; was jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF f.removal_requested_at IS NULL OR f.removed_at IS NOT NULL THEN PERFORM public.rcol_err('/code', 'no_pending_removal', 'No removal is pending for this column.'); END IF;
  was := jsonb_build_object('removal_reason', f.removal_reason, 'removal_requested_at', f.removal_requested_at, 'removal_due_at', f.removal_due_at);
  UPDATE public.register_fields SET removal_reason = NULL, removal_requested_at = NULL, removal_requested_by = NULL, removal_due_at = NULL, version = version + 1
   WHERE register_key = p_register AND code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_removal_cancel', 'register_field', p_register || ':' || p_code, was, NULL, p_reason);
  RETURN jsonb_build_object('code', p_code, 'version', f.version, 'state', 'none');
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_removal_finish(p_register text, p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; deps jsonb; blockers jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF f.removed_at IS NOT NULL THEN PERFORM public.rcol_err('/code', 'already_removed', 'The removal of this column is already finished.'); END IF;
  IF f.removal_requested_at IS NULL THEN PERFORM public.rcol_err('/code', 'no_pending_removal', 'No removal is pending for this column.'); END IF;
  IF f.is_active OR f.is_system THEN PERFORM public.rcol_err('/code', 'not_removable', 'Only a deactivated, unprotected column can be retired.'); END IF;
  IF now() < f.removal_due_at THEN PERFORM public.rcol_err('/code', 'grace_not_over', 'The grace period ends at ' || to_char(f.removal_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.'); END IF;
  deps := coalesce(public.admin_reg_field_impact(p_register, p_code) -> 'dependencies', '{}'::jsonb);
  blockers := jsonb_strip_nulls(jsonb_build_object('computed_columns', nullif(deps -> 'computed_columns', '[]'::jsonb), 'derive_rules', nullif(deps -> 'derive_rules', '[]'::jsonb), 'link_triggers', nullif(deps -> 'link_triggers', '[]'::jsonb)));
  IF blockers <> '{}'::jsonb THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Other parts of the system still use this column. Change them first: ' || blockers::text));
  END IF;
  UPDATE public.register_fields SET removed_at = now(), removed_by = public.app_actor(), in_list = false, in_filter = false, in_template = false, in_export = false, version = version + 1
   WHERE register_key = p_register AND code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_removal_finish', 'register_field', p_register || ':' || p_code, NULL,
    jsonb_build_object('removal_reason', f.removal_reason, 'removed_at', f.removed_at,
      'records_with_value', (public.reg_field_usage(p_register, p_code) ->> 'records_with_value')::int, 'values_kept', true), p_reason);
  RETURN jsonb_build_object('code', p_code, 'version', f.version, 'state', 'retired', 'removed_at', f.removed_at,
    'detail', 'The column is retired. Every value it holds is kept. Reactivate the column to bring it back.');
END $$;

CREATE OR REPLACE FUNCTION admin_reg_field_lifecycle(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.rcol_need_register(p_register);
  RETURN coalesce((SELECT jsonb_object_agg(f.code, jsonb_build_object(
            'hidden_reason', f.hidden_reason, 'hidden_at', f.hidden_at, 'hidden_by', f.hidden_by,
            'removal_state', CASE WHEN f.removed_at IS NOT NULL THEN 'retired' WHEN f.removal_requested_at IS NOT NULL THEN 'pending' ELSE 'none' END,
            'removal_reason', f.removal_reason, 'removal_requested_at', f.removal_requested_at, 'removal_requested_by', f.removal_requested_by,
            'removal_due_at', f.removal_due_at, 'removed_at', f.removed_at, 'removed_by', f.removed_by))
          FROM public.register_fields f
         WHERE f.register_key = p_register AND (f.hidden_at IS NOT NULL OR f.removal_requested_at IS NOT NULL OR f.removed_at IS NOT NULL)), '{}'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_reg_field_removal_schedule(text,text,text,integer,integer)', 'admin_reg_field_removal_cancel(text,text,text,integer)',
                           'admin_reg_field_removal_finish(text,text,text,integer)', 'admin_reg_field_lifecycle(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
