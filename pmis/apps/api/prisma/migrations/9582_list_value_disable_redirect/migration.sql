-- 9582_list_value_disable_redirect (features review C9, contract 0.15.9582): deactivate a list value with a preview and an optional redirect.
-- Mirror: apps/api/prisma/migrations/9582_list_value_disable_redirect/migration.sql (kept byte-identical).
--
-- WHAT. A list value that data points at is never hard-deleted (owner rule 2026-11-04): it is deactivated. This adds the two
--   things the reviewer asked for around that: a PREVIEW (how many records, dependent values, grid columns and template fields
--   use the value, before the decision) and an optional REDIRECT (another active value of the same list the disabled one points
--   at; stored data keeps its code, the pointer tells every screen what to use instead). A reason and an audit row as always.
--   1. list_values.redirect_to: the optional target (an active value of the same list, never the value itself).
--   2. admin_list_value_usage(catalogue, id): the preview counts, same sources as list_value_in_use.
--   3. admin_disable_list_value(catalogue, id, redirect, reason, version): deactivates with the redirect; audited
--      (list_value_deactivate, before/after carry the pointer). Re-activating clears the pointer (admin_save_list_value rule).

ALTER TABLE list_values ADD COLUMN redirect_to uuid REFERENCES list_values(id) ON UPDATE CASCADE ON DELETE SET NULL;
COMMENT ON COLUMN list_values.redirect_to IS 'C9 (9582): the active value of the same list a deactivated value points at; informational, no data is rewritten.';

-- list_value_json carries the pointer (full replace of the 0101 text; no later patch touches it).
CREATE OR REPLACE FUNCTION list_value_json(v public.list_values) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', v.id, 'code', v.code, 'label_en', v.label_en, 'label_ar', v.label_ar, 'aliases', to_jsonb(v.aliases), 'groups', to_jsonb(v.groups),
    'sort_order', v.sort_order, 'is_active', v.is_active, 'version', v.version, 'colour', v.colour, 'is_default', v.is_default,
    'parent_value_id', v.parent_value_id, 'parent_code', (SELECT p.code FROM public.list_values p WHERE p.id = v.parent_value_id),
    'deactivate_reason', v.deactivate_reason, 'deactivated_at', v.deactivated_at,
    'redirect_to', v.redirect_to, 'redirect_code', (SELECT r.code FROM public.list_values r WHERE r.id = v.redirect_to))
$$;

-- The preview: how the value is used (the four sources of list_value_in_use, counted).
CREATE OR REPLACE FUNCTION admin_list_value_usage(p_catalogue text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cat public.list_catalogues%ROWTYPE; v public.list_values%ROWTYPE; n_records bigint; n_dependents bigint; n_columns bigint; n_templates bigint;
BEGIN
  PERFORM public.calc_require_admin('fields', false);
  SELECT * INTO cat FROM public.list_catalogues WHERE code = p_catalogue;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The list does not exist.')); END IF;
  SELECT * INTO v FROM public.list_values WHERE id = p_id AND catalogue_code = cat.code;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The value does not exist in this list.')); END IF;
  SELECT count(*) INTO n_records FROM public.register_fields f JOIN public.register_records r ON r.register_key = f.register_key
    WHERE f.list_catalogue = cat.code AND (r.data -> f.code = to_jsonb(v.code) OR (jsonb_typeof(r.data -> f.code) = 'array' AND r.data -> f.code ? v.code));
  SELECT count(*) INTO n_dependents FROM public.list_values d WHERE d.parent_value_id = v.id;
  SELECT count(*) INTO n_columns FROM public.register_fields f, jsonb_array_elements(CASE WHEN jsonb_typeof(f.options -> 'columns') = 'array' THEN f.options -> 'columns' ELSE '[]'::jsonb END) c
    WHERE c ->> 'list_catalogue' = cat.code;
  SELECT count(*) INTO n_templates FROM public.template_task_fields t WHERE t.list_catalogue = cat.code;
  RETURN jsonb_build_object('records', n_records, 'dependent_values', n_dependents, 'grid_columns', n_columns, 'template_fields', n_templates,
    'uses', n_records + n_dependents + n_columns + n_templates);
END $$;

-- Deactivate with the optional redirect. The value stays readable (stored codes still resolve); the pointer is only a hint.
CREATE OR REPLACE FUNCTION admin_disable_list_value(p_catalogue text, p_id uuid, p_redirect uuid, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cat public.list_catalogues%ROWTYPE; v public.list_values%ROWTYPE; old_v public.list_values%ROWTYPE; tgt public.list_values%ROWTYPE; actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cat FROM public.list_catalogues WHERE code = p_catalogue FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The list does not exist.')); END IF;
  IF cat.code = 'TeamSpecialization' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'managed_elsewhere', 'This list mirrors another table and is never edited on its own.')));
  END IF;
  SELECT * INTO v FROM public.list_values WHERE id = p_id AND catalogue_code = cat.code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The value does not exist in this list.')); END IF;
  IF p_version IS NOT NULL AND p_version <> v.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The value changed since you read it. Reload and try again.')); END IF;
  IF NOT v.is_active THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The value is already deactivated.')); END IF;
  IF p_redirect IS NOT NULL THEN
    SELECT * INTO tgt FROM public.list_values x WHERE x.id = p_redirect AND x.catalogue_code = cat.code;
    IF NOT FOUND OR NOT tgt.is_active OR tgt.id = v.id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/redirect_value_id', 'invalid', 'The redirect target is another active value of the same list.')));
    END IF;
  END IF;
  old_v := v;
  UPDATE public.list_values SET is_active = false, deactivate_reason = p_reason, deactivated_at = now(), deactivated_by = actor,
    redirect_to = p_redirect, version = version + 1, updated_at = now(), updated_by = actor
  WHERE id = v.id RETURNING * INTO v;
  PERFORM public.list_refresh_fields(cat.code);
  UPDATE public.list_catalogues SET version = version + 1, updated_at = now(), updated_by = actor WHERE code = cat.code;
  PERFORM public.log_audit_write('list_value_deactivate', 'list_catalogue', cat.code || ':' || v.code, public.list_value_json(old_v), public.list_value_json(v), p_reason);
  RETURN jsonb_build_object('id', v.id, 'version', v.version, 'redirect_to', v.redirect_to);
END $$;

-- Re-activating a value clears the redirect pointer (the value stands on its own again).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_list_value(text,uuid,jsonb,text,integer)'::regprocedure);
  IF position('redirect_to = CASE' IN def) = 0 THEN
    IF position('deactivated_by = CASE' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_value: the deactivate block anchor was not found'; END IF;
    def := replace(def,
      E'deactivated_by = CASE WHEN (p_patch ->> \'is_active\') = \'false\' AND old_v.is_active THEN actor\n                            WHEN (p_patch ->> \'is_active\') = \'true\' THEN NULL ELSE deactivated_by END,',
      E'deactivated_by = CASE WHEN (p_patch ->> \'is_active\') = \'false\' AND old_v.is_active THEN actor\n                            WHEN (p_patch ->> \'is_active\') = \'true\' THEN NULL ELSE deactivated_by END,\n      redirect_to = CASE WHEN (p_patch ->> \'is_active\') = \'true\' THEN NULL ELSE redirect_to END,');
  END IF;
  EXECUTE def;
END $$;

-- Ownership and grants (0166 pattern; the app reaches the doors through the admin grants, like admin_save_list_value)
DO $$
BEGIN
  ALTER FUNCTION admin_list_value_usage(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION admin_disable_list_value(text, uuid, uuid, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_list_value_usage(text, uuid), admin_disable_list_value(text, uuid, uuid, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_list_value_usage(text, uuid), admin_disable_list_value(text, uuid, uuid, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_list_value_usage(text, uuid), admin_disable_list_value(text, uuid, uuid, text, integer) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_list_value_usage(text, uuid), admin_disable_list_value(text, uuid, uuid, text, integer) TO pmis_app;
  END IF;
END $$;
