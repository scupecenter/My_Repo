-- 9535_list_value_redirect: retire a list value and send its open records to another value (features review C9; contract 0.15.9535).
-- Mirror: apps/api/prisma/migrations/9535_list_value_redirect/migration.sql (kept byte-identical).
--
-- Owner rule (owner-answers-2026-11-04): a value that data points to is never hard deleted. C9 is accepted as "deactivate, with an optional
-- redirect, a preview, a reason and an audit row". admin_redirect_list_value(catalogue, value, target, reason, apply, version):
--   * apply = false (default): a preview only. It counts, per register field of the list, the records that hold the value. Nothing is written.
--   * apply = true: in one step, the open versions (entry, in review, in approval) of those records get the target value in place of the old
--     one (a multi-select field keeps one copy of the target), their If-Match counter moves by one so an open editor sees a conflict, and the
--     old value is deactivated through admin_save_list_value (so the rules for the default value, dependent values, the Severity mirror and
--     the reason stay in one place). Approved and voided versions are history: they are never rewritten and are only counted (`history_records`);
--     a new version of such a record may keep the inactive value, as for any deactivated value.
--   * Child-list columns and task template fields bound to the list are not rewritten; `not_rewritten` names them.
-- System Admin or a delegate of fields edit for all regions (calc_require_admin), a reason (calc_require_reason), audit `list_value_redirect`.
-- Additive. No table, column, permission key or role. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION admin_redirect_list_value(p_catalogue text, p_id uuid, p_to uuid, p_reason text, p_apply boolean DEFAULT false, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
-- grant-gate: calc_require_admin('fields', true) below, the same gate as admin_save_list_value; the actor is read for the audit row only
DECLARE
  cat public.list_catalogues%ROWTYPE; src public.list_values%ROWTYPE; dst public.list_values%ROWTYPE; f record; n integer;
  actor uuid := public.app_actor(); total integer := 0; kept integer := 0; by_field jsonb := '[]'::jsonb; left_over jsonb := '[]'::jsonb;
  open_states text[] := ARRAY['entry', 'in_review', 'in_approval']; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cat FROM public.list_catalogues WHERE code = p_catalogue FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The list does not exist.')); END IF;
  IF cat.code = 'TeamSpecialization' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'managed_elsewhere', 'This list mirrors another table and is never edited on its own.')));
  END IF;
  IF cat.code = 'Severity' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'mirrored_list',
      'The list Severity follows the snag severities (Settings, QC snag severities): change them there (Q260).')));
  END IF;
  SELECT * INTO src FROM public.list_values WHERE id = p_id AND catalogue_code = cat.code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The value does not exist in this list.')); END IF;
  SELECT * INTO dst FROM public.list_values WHERE id = p_to AND catalogue_code = cat.code FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'unknown_value', 'The target value does not exist in this list.')));
  END IF;
  IF src.id = dst.id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'same_value', 'Choose another value as the target.')));
  END IF;
  IF NOT dst.is_active THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'target_inactive', 'The target value is deactivated.')));
  END IF;
  IF NOT src.is_active THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'already_inactive', 'The value is already deactivated.')));
  END IF;
  IF p_version IS NOT NULL AND p_version <> src.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The value changed since you read it. Reload and try again.'));
  END IF;

  FOR f IN SELECT d.register_key, d.code FROM public.register_fields d WHERE d.list_catalogue = cat.code ORDER BY d.register_key, d.code LOOP
    SELECT count(*) INTO n FROM public.register_records r
      WHERE r.register_key = f.register_key AND r.state = ANY(open_states)
        AND (r.data -> f.code = to_jsonb(src.code) OR (jsonb_typeof(r.data -> f.code) = 'array' AND r.data -> f.code ? src.code));
    SELECT kept + count(*) INTO kept FROM public.register_records r
      WHERE r.register_key = f.register_key AND NOT (r.state = ANY(open_states))
        AND (r.data -> f.code = to_jsonb(src.code) OR (jsonb_typeof(r.data -> f.code) = 'array' AND r.data -> f.code ? src.code));
    IF n > 0 THEN
      by_field := by_field || jsonb_build_object('register_key', f.register_key, 'field', f.code, 'records', n);
      total := total + n;
      IF p_apply THEN
        UPDATE public.register_records r SET version = r.version + 1,
          data = jsonb_set(r.data, ARRAY[f.code],
            CASE WHEN jsonb_typeof(r.data -> f.code) = 'array' THEN
              (SELECT coalesce(jsonb_agg(d.e ORDER BY d.o), '[]'::jsonb) FROM (
                 SELECT s.e, min(s.o) AS o FROM (
                   SELECT CASE WHEN a.x = to_jsonb(src.code) THEN to_jsonb(dst.code) ELSE a.x END AS e, a.o
                   FROM jsonb_array_elements(r.data -> f.code) WITH ORDINALITY AS a(x, o)) s
                 GROUP BY s.e) d)
            ELSE to_jsonb(dst.code) END)
        WHERE r.register_key = f.register_key AND r.state = ANY(open_states)
          AND (r.data -> f.code = to_jsonb(src.code) OR (jsonb_typeof(r.data -> f.code) = 'array' AND r.data -> f.code ? src.code));
      END IF;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.register_fields d, jsonb_array_elements(CASE WHEN jsonb_typeof(d.options -> 'columns') = 'array' THEN d.options -> 'columns' ELSE '[]'::jsonb END) c
             WHERE c ->> 'list_catalogue' = cat.code) THEN
    left_over := left_over || to_jsonb('child_list_columns'::text);
  END IF;
  IF EXISTS (SELECT 1 FROM public.template_task_fields t WHERE t.list_catalogue = cat.code) THEN
    left_over := left_over || to_jsonb('task_fields'::text);
  END IF;

  IF p_apply THEN
    PERFORM public.admin_save_list_value(cat.code, src.id, jsonb_build_object('is_active', false), p_reason, p_version);
    PERFORM public.list_refresh_fields(cat.code);
    PERFORM public.log_audit_write('list_value_redirect', 'list_catalogue', cat.code || ':' || src.code, public.list_value_json(src),
      jsonb_build_object('to', dst.code, 'records', total, 'history_records', kept, 'fields', by_field), p_reason);
  END IF;
  res := jsonb_build_object('applied', coalesce(p_apply, false), 'from', src.code, 'to', dst.code, 'records', total, 'history_records', kept,
    'fields', by_field, 'not_rewritten', left_over);
  RETURN res;
END $$;

DO $$
DECLARE f text := 'admin_redirect_list_value(text,uuid,uuid,text,boolean,integer)';
BEGIN
  EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END IF;
END $$;
