-- 9553 (P3, columns-and-direct-edit plan 2026-11-25): the tick matrix per column gains Form and Import, and the reason rules follow the plan.
--   in_form: the column shows in the record form of the register. in_import: the import of the register file reads the column; a column with
--   in_import = false stays in the template as a grey locked column and is never read (like a computed column or the record ID).
--   Reason rules: a reason is optional for an add and for a pure rename (labels only). A delete, a type change, hiding in the template and
--   every other change keep the reason.
ALTER TABLE public.register_fields ADD COLUMN in_form boolean NOT NULL DEFAULT true;
ALTER TABLE public.register_fields ADD COLUMN in_import boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.register_fields.in_form IS '9553: the column shows in the record form.';
COMMENT ON COLUMN public.register_fields.in_import IS '9553: the import of the register file reads the column (false: a grey locked column in the template, never read).';

CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f public.register_fields%ROWTYPE; old_f public.register_fields%ROWTYPE; k text; errs jsonb := '[]'::jsonb;
  to_t text; from_t text; new_type text; new_opts jsonb; new_cat text; conv jsonb; u jsonb; sys_keys text[] := ARRAY['label_en', 'label_ar', 'section', 'sort_order', 'in_list', 'in_filter', 'in_template', 'in_export', 'in_form', 'in_import'];
  converted int := 0; missing int := NULL; match_key boolean; changed_type boolean; st record; dcode text; dres jsonb; fm jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.rcol_need_register(p_register);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN p_patch := '{}'::jsonb; END IF;
  -- 9553: a reason is optional for an add and for a pure rename (labels only); a delete, a type change, hiding in the template and every other change keep it.
  IF NOT p_create AND EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('label_en', 'label_ar')) THEN
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF k NOT IN ('label_en', 'label_ar', 'field_type', 'required', 'list_catalogue', 'section', 'sort_order', 'in_list', 'in_filter', 'in_template', 'in_export', 'in_form', 'in_import', 'is_active', 'columns', 'formula') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This key cannot be set.');
    END IF;
  END LOOP;
  IF p_patch ? 'label_en' AND char_length(btrim(coalesce(p_patch ->> 'label_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || public.reg_err_item('/label_en', 'invalid', 'A label of 1 to 200 characters.'); END IF;
  IF p_patch ? 'label_ar' AND p_patch ->> 'label_ar' IS NOT NULL AND char_length(btrim(p_patch ->> 'label_ar')) > 200 THEN errs := errs || public.reg_err_item('/label_ar', 'invalid', 'Up to 200 characters.'); END IF;
  IF p_patch ? 'field_type' AND coalesce(p_patch ->> 'field_type', '') NOT IN ('text', 'long_text', 'email', 'phone', 'link', 'datetime', 'number', 'currency', 'percentage', 'date', 'yes_no', 'list', 'multi_list', 'user', 'multi_user', 'site', 'multi_site', 'external_party', 'warehouse_item', 'document', 'child_list', 'computed') THEN
    errs := errs || public.reg_err_item('/field_type', 'invalid', 'Not a column type.');
  END IF;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order')::numeric NOT BETWEEN 0 AND 100000) THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number from 0 to 100000.'); END IF;
  FOREACH k IN ARRAY ARRAY['required', 'in_list', 'in_filter', 'in_template', 'in_export', 'in_form', 'in_import', 'is_active'] LOOP
    IF p_patch ? k AND jsonb_typeof(p_patch -> k) <> 'boolean' THEN errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF p_patch ? 'section' AND p_patch ->> 'section' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.register_sections s WHERE s.register_key = p_register AND s.name_en = p_patch ->> 'section') THEN
    errs := errs || public.reg_err_item('/section', 'unknown_section', 'This section does not exist in the register: add it first.');
  END IF;
  IF p_patch ? 'list_catalogue' AND p_patch ->> 'list_catalogue' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = p_patch ->> 'list_catalogue' AND c.is_active) THEN
    errs := errs || public.reg_err_item('/list_catalogue', 'unknown_list', 'This list does not exist or is inactive.');
  END IF;
  IF p_patch ? 'columns' AND (jsonb_typeof(p_patch -> 'columns') <> 'array' OR jsonb_array_length(p_patch -> 'columns') = 0) THEN errs := errs || public.reg_err_item('/columns', 'invalid', 'A child list needs at least one column.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_create THEN
    IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{0,40}$' THEN PERFORM public.rcol_err('/code', 'invalid', 'A code of lower-case letters, digits and _ (starting with a letter, up to 41 characters).'); END IF;
    IF EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_code) THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This register has a column with this code already (it may be inactive).'));
    END IF;
    IF NOT (p_patch ? 'label_en') THEN PERFORM public.rcol_err('/label_en', 'required', 'The English label is required.'); END IF;
    IF NOT (p_patch ? 'field_type') THEN PERFORM public.rcol_err('/field_type', 'required', 'The type is required.'); END IF;
    to_t := p_patch ->> 'field_type';
    IF to_t IN ('list', 'multi_list') AND p_patch ->> 'list_catalogue' IS NULL THEN PERFORM public.rcol_err('/list_catalogue', 'required', 'A list column needs a list.'); END IF;
    IF to_t = 'child_list' AND NOT (p_patch ? 'columns') THEN PERFORM public.rcol_err('/columns', 'required', 'A child list needs its columns.'); END IF;
    IF to_t = 'computed' THEN PERFORM public.rcol_check_formula(p_register, p_patch -> 'formula'); END IF;
    SELECT * INTO st FROM public.rcol_storage(to_t, p_patch ->> 'list_catalogue', p_patch -> 'columns', p_patch -> 'formula');
    new_type := st.o_type; new_opts := st.o_options;
    IF to_t = 'document' THEN
      -- the Document Library slot of the column: one document type placed on this register, published at once (mandatory only when the column is required)
      dcode := 'RC_' || upper(left(regexp_replace(p_register || '_' || p_code, '[^a-zA-Z0-9]', '_', 'g'), 24)) || '_' || upper(substr(md5(p_register || ':' || p_code), 1, 3));
      dres := public.admin_save_document_type(NULL, jsonb_build_object('code', dcode, 'name_en', (CASE WHEN length(btrim(p_patch ->> 'label_en')) >= 2 THEN btrim(p_patch ->> 'label_en') ELSE btrim(p_patch ->> 'label_en') || ' (document)' END), 'name_ar', nullif(btrim(coalesce(p_patch ->> 'label_ar', '')), ''),
                'mandatory', coalesce((p_patch ->> 'required')::boolean, false), 'placements', jsonb_build_array(jsonb_build_object('target', 'register', 'ref', p_register))), p_reason, NULL);
      PERFORM public.admin_publish_document_type((dres ->> 'id')::uuid, NULL, 'new_only', current_date, p_reason);
      new_opts := jsonb_build_object('doc_type_code', dcode);
    END IF;
    INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, options, in_list, section, sort_order, is_active, list_catalogue, derived,
                                        in_filter, in_template, in_export, in_form, in_import)
    VALUES (p_register, p_code, btrim(p_patch ->> 'label_en'), nullif(btrim(coalesce(p_patch ->> 'label_ar', '')), ''), new_type, coalesce((p_patch ->> 'required')::boolean, false), new_opts,
            coalesce((p_patch ->> 'in_list')::boolean, false), p_patch ->> 'section',
            coalesce((p_patch ->> 'sort_order')::int, (SELECT coalesce(max(x.sort_order), 0) + 10 FROM public.register_fields x WHERE x.register_key = p_register)), true,
            st.o_catalogue, to_t = 'computed',
            coalesce((p_patch ->> 'in_filter')::boolean, false), coalesce((p_patch ->> 'in_template')::boolean, true), coalesce((p_patch ->> 'in_export')::boolean, true),
            coalesce((p_patch ->> 'in_form')::boolean, true), coalesce((p_patch ->> 'in_import')::boolean, true))
    RETURNING * INTO f;
    PERFORM public.log_audit_write('register_field_create', 'register_field', p_register || ':' || p_code, NULL, public.rcol_json(f), p_reason);
    RETURN jsonb_build_object('code', f.code, 'version', f.version, 'converted', 0);
  END IF;

  old_f := public.rcol_lock(p_register, p_code);
  f := old_f;
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF p_patch = '{}'::jsonb THEN PERFORM public.rcol_err('/', 'required', 'Change at least one field.'); END IF;

  IF old_f.is_system THEN
    FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
      IF NOT (k = ANY (sys_keys)) THEN
        PERFORM public.wf_err('system_field', jsonb_build_object('detail', 'This column is protected: ' || coalesce(old_f.system_reason, 'code depends on it') || ' You can rename it, reorder it, move it to another section and show or hide it, but not change its type, requirement or list, or deactivate it.', 'reason', old_f.system_reason, 'key', k));
      END IF;
    END LOOP;
    IF p_patch ? 'in_template' AND (p_patch ->> 'in_template')::boolean = false THEN
      SELECT EXISTS (SELECT 1 FROM public.template_definitions t, jsonb_array_elements(coalesce(t.match_keys, '[]'::jsonb)) mk, jsonb_array_elements_text(mk) e
                     WHERE t.register_key = p_register AND e = p_code) INTO match_key;
      IF match_key THEN PERFORM public.rcol_err('/in_template', 'match_key', 'This column is a natural key of the register template and stays in it.'); END IF;
    END IF;
  END IF;

  f.label_en := coalesce(btrim(p_patch ->> 'label_en'), f.label_en);
  IF p_patch ? 'label_ar' THEN f.label_ar := nullif(btrim(coalesce(p_patch ->> 'label_ar', '')), ''); END IF;
  IF p_patch ? 'section' THEN f.section := p_patch ->> 'section'; END IF;
  f.sort_order := coalesce((p_patch ->> 'sort_order')::int, f.sort_order);
  f.in_list := coalesce((p_patch ->> 'in_list')::boolean, f.in_list);
  f.in_filter := coalesce((p_patch ->> 'in_filter')::boolean, f.in_filter);
  f.in_template := coalesce((p_patch ->> 'in_template')::boolean, f.in_template);
  f.in_export := coalesce((p_patch ->> 'in_export')::boolean, f.in_export);
  f.in_form := coalesce((p_patch ->> 'in_form')::boolean, f.in_form);
  f.in_import := coalesce((p_patch ->> 'in_import')::boolean, f.in_import);
  f.is_active := coalesce((p_patch ->> 'is_active')::boolean, f.is_active);
  IF p_patch ? 'required' THEN
    f.required := (p_patch ->> 'required')::boolean;
    IF f.required AND NOT old_f.required THEN missing := (public.reg_field_usage(p_register, p_code) ->> 'records_missing_value')::int; END IF;
  END IF;

  from_t := public.rcol_eff_type(old_f.field_type, old_f.options);
  IF p_patch ? 'formula' THEN
    IF from_t <> 'computed' THEN PERFORM public.rcol_err('/formula', 'invalid', 'Only a computed column has a formula.'); END IF;
    PERFORM public.rcol_check_formula(p_register, p_patch -> 'formula');
    f.options := jsonb_build_object('formula', p_patch -> 'formula');
  END IF;
  to_t := coalesce(p_patch ->> 'field_type', from_t);
  new_cat := CASE WHEN p_patch ? 'list_catalogue' THEN p_patch ->> 'list_catalogue' ELSE old_f.list_catalogue END;
  changed_type := to_t <> from_t OR (to_t IN ('list', 'multi_list') AND new_cat IS DISTINCT FROM old_f.list_catalogue);
  IF changed_type THEN
    IF to_t IN ('list', 'multi_list') AND new_cat IS NULL THEN PERFORM public.rcol_err('/list_catalogue', 'required', 'A list column needs a list.'); END IF;
    IF to_t = 'child_list' AND NOT (p_patch ? 'columns') THEN PERFORM public.rcol_err('/columns', 'required', 'A child list needs its columns.'); END IF;
    IF to_t IN ('computed', 'document', 'child_list') OR from_t IN ('computed', 'document', 'child_list') THEN
      PERFORM public.rcol_err('/field_type', 'not_convertible', 'A computed, document or child list column keeps its type: add a new column instead.');
    END IF;
    u := public.reg_field_usage(p_register, p_code);
    IF (u ->> 'records_with_value')::int > 0 THEN
      conv := public.rcol_conversion(p_register, p_code, to_t, new_cat, false);
      IF (conv ->> 'failed')::int > 0 THEN
        PERFORM public.wf_err('conversion_blocked', jsonb_build_object('detail', 'Some values cannot be converted to the new type; fix or clear them first.', 'conversion', conv));
      END IF;
      IF NOT coalesce(p_confirm_conversion, false) THEN
        PERFORM public.wf_err('conversion_unconfirmed', jsonb_build_object('detail', 'Every value converts. Confirm the conversion to continue.', 'conversion', conv));
      END IF;
      conv := public.rcol_conversion(p_register, p_code, to_t, new_cat, true);
      converted := (conv ->> 'rewritten')::int;
    END IF;
    SELECT * INTO st FROM public.rcol_storage(to_t, new_cat, p_patch -> 'columns', NULL);
    f.field_type := st.o_type; f.list_catalogue := st.o_catalogue; f.options := st.o_options;
  END IF;

  UPDATE public.register_fields x SET label_en = f.label_en, label_ar = f.label_ar, field_type = f.field_type, required = f.required, options = f.options, list_catalogue = f.list_catalogue,
    section = f.section, sort_order = f.sort_order, in_list = f.in_list, in_filter = f.in_filter, in_template = f.in_template, in_export = f.in_export, in_form = f.in_form, in_import = f.in_import, is_active = f.is_active,
    version = x.version + 1
  WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write(CASE WHEN old_f.is_active AND NOT f.is_active THEN 'register_field_deactivate' WHEN NOT old_f.is_active AND f.is_active THEN 'register_field_reactivate'
                                      WHEN changed_type THEN 'register_field_type_change' ELSE 'register_field_update' END,
    'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f) || CASE WHEN changed_type THEN jsonb_build_object('values_rewritten', converted) ELSE '{}'::jsonb END, p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'converted', converted, 'records_missing_value', missing);
END $$;

-- rcol_json: the audit snapshot of a column carries the two new flags.
CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'in_form', f.in_form, 'in_import', f.in_import, 'is_active', f.is_active, 'is_system', f.is_system, 'version', f.version)
$$;

-- tpl_columns: a field element carries in_import so the template build can grey the column and the import can skip it.
ALTER FUNCTION tpl_columns(text) RENAME TO tpl_columns_core;
CREATE OR REPLACE FUNCTION tpl_columns(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(CASE WHEN t.e ->> 'kind' = 'field'
      THEN t.e || jsonb_build_object('data_type', (SELECT public.rcol_eff_type(f.field_type, f.options) FROM public.register_fields f WHERE f.register_key = p_register AND f.code = t.e ->> 'code'),
          'in_import', (SELECT f.in_import FROM public.register_fields f WHERE f.register_key = p_register AND f.code = t.e ->> 'code'))
      ELSE t.e END ORDER BY t.o), '[]'::jsonb)
  FROM jsonb_array_elements(public.tpl_columns_core(p_register)) WITH ORDINALITY AS t(e, o)
$$;
ALTER FUNCTION tpl_columns_core(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION tpl_columns_core(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tpl_columns_core(text) TO pmis_definer;
ALTER FUNCTION tpl_columns(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION tpl_columns(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tpl_columns(text) TO pmis_definer, pmis_app;
