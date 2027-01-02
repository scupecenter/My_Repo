-- 202701021352_custom_field_link_type: LNK-20 (gap 20), a custom field can be a link to a site, a task or a register record.
-- Mirror: db/sql/202701021352_custom_field_link_type.sql (kept byte-identical).
--
-- Additive. One new value of the FieldDataType enum, `link`, and two keys in the field's `validation` object:
--   link_target   site | task | record   (required for a link field)
--   register_key  the register of a `record` link (required then)
--   number_field  optional, record link: the code of the register field that holds the record's number, so an import or a person can name the record by number
-- A link value is the id of the target as a string: sites.id, task_instances.id, or register_records.entity_id (the logical record, as the register link columns store it).
-- custom_check_value() (patched in place, by anchor) checks the target exists and is readable by the caller (the check runs with the caller's row security, so a person cannot link what
-- they cannot see). admin_save_field() (patched in place) accepts the two validation keys and checks them when the field is created. Nothing else changes: no existing field, value, grant or function
-- behaviour changes, and no field has the new type until a System Admin creates one.
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'link';

DO $$
DECLARE def text; a1 text := E'    WHEN ''file'' THEN\n';
BEGIN
  def := pg_get_functiondef('public.custom_check_value(public.field_definitions, jsonb)'::regprocedure);
  IF position('link_target' IN def) = 0 THEN
    IF position(a1 IN def) = 0 THEN RAISE EXCEPTION 'custom_check_value: the file branch was not found'; END IF;
    def := replace(def, a1,
E'    WHEN ''link'' THEN
      IF t <> ''string'' OR (v #>> ''{}'') !~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN RETURN ''must be the id of the linked item''; END IF;
      CASE f.validation->>''link_target''
        WHEN ''site'' THEN
          IF NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = (v #>> ''{}'')::uuid) THEN RETURN ''unknown site''; END IF;
        WHEN ''task'' THEN
          IF NOT EXISTS (SELECT 1 FROM public.task_instances ti WHERE ti.id = (v #>> ''{}'')::uuid) THEN RETURN ''unknown task''; END IF;
        WHEN ''record'' THEN
          IF NOT EXISTS (SELECT 1 FROM public.register_records rr WHERE rr.entity_id = (v #>> ''{}'')::uuid AND rr.is_current AND rr.register_key = f.validation->>''register_key'') THEN RETURN ''unknown record''; END IF;
        ELSE RETURN ''the link field has no target'';
      END CASE;
' || a1);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; a1 text := '''min_length'',''max_length'',''pattern'')'; a2 text := E'  lv := p_input -> ''list_values'';\n';
BEGIN
  def := pg_get_functiondef('public.admin_save_field(uuid, jsonb, text, integer)'::regprocedure);
  IF position('link_target' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the validation keys anchor was not found'; END IF;
    def := replace(def, a1, '''min_length'',''max_length'',''pattern'',''link_target'',''register_key'',''number_field'')');
    def := replace(def, a2,
E'  IF v_type = ''link'' AND (creating OR p_input ? ''validation'') THEN
    IF NOT (coalesce(p_input -> ''validation'' ->> ''link_target'', cur.validation ->> ''link_target'', '''') IN (''site'', ''task'', ''record'')) THEN
      errs := errs || public.reg_err_item(''/validation/link_target'', ''required'', ''A link field names its target: site, task or record.'');
    ELSIF coalesce(p_input -> ''validation'' ->> ''link_target'', cur.validation ->> ''link_target'') = ''record''
          AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = coalesce(p_input -> ''validation'' ->> ''register_key'', cur.validation ->> ''register_key'')) THEN
      errs := errs || public.reg_err_item(''/validation/register_key'', ''required'', ''A record link names an existing register.'');
    END IF;
    IF p_input -> ''validation'' ? ''number_field'' AND (jsonb_typeof(p_input -> ''validation'' -> ''number_field'') <> ''string'' OR (p_input -> ''validation'' ->> ''number_field'') !~ ''^[a-z][a-z0-9_]{0,40}$'') THEN
      errs := errs || public.reg_err_item(''/validation/number_field'', ''invalid'', ''The code of the register field that holds the record number.'');
    END IF;
  ELSIF v_type IS DISTINCT FROM ''link'' AND p_input ? ''validation'' AND jsonb_typeof(p_input -> ''validation'') = ''object'' AND (p_input -> ''validation'' ? ''link_target'' OR p_input -> ''validation'' ? ''register_key'' OR p_input -> ''validation'' ? ''number_field'') THEN
    errs := errs || public.reg_err_item(''/validation'', ''invalid'', ''Only a link field has a link target.'');
  END IF;
' || a2);
    EXECUTE def;
  END IF;
END $$;

-- the label and the page of a link value, for display. SECURITY INVOKER: the caller sees only what their row security lets them read; an unreadable or deleted target gives NULL (the id shows without a label).
CREATE OR REPLACE FUNCTION custom_link_json(p_target text, p_register text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT CASE p_target
    WHEN 'site' THEN (SELECT jsonb_build_object('label', s.site_code || ' · ' || s.name, 'href', '/sites/' || s.id::text) FROM public.sites s WHERE s.id = p_id)
    WHEN 'task' THEN (SELECT jsonb_build_object('label', td.name_en || ' · ' || s.site_code, 'href', '/sites/' || s.id::text) FROM public.task_instances ti
                        JOIN public.task_definitions td ON td.id = ti.task_def_id JOIN public.sites s ON s.id = ti.site_id WHERE ti.id = p_id)
    WHEN 'record' THEN (SELECT jsonb_build_object('label', d.name_en || coalesce(' · ' || s.site_code, ''), 'href', '/registers/' || rr.register_key || '/records/' || rr.entity_id::text)
                          FROM public.register_records rr JOIN public.register_definitions d ON d.register_key = rr.register_key LEFT JOIN public.sites s ON s.id = rr.site_id
                         WHERE rr.entity_id = p_id AND rr.is_current AND rr.register_key = p_register LIMIT 1)
  END
$$;

-- find a link target by what a person or an import file writes: a Site ID (site), "SITE-ID:TASK-CODE" (task), or the record number in validation.number_field (record).
-- A uuid is accepted as it is. NULL when nothing, or more than one item, matches. SECURITY INVOKER: only what the caller may read is found.
CREATE OR REPLACE FUNCTION custom_link_resolve(p_target text, p_register text, p_number_field text, p_text text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE t text := btrim(coalesce(p_text, '')); r uuid; n integer;
BEGIN
  IF t = '' THEN RETURN NULL; END IF;
  IF t ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN t::uuid; END IF;
  IF p_target = 'site' THEN
    SELECT s.id INTO r FROM public.sites s WHERE upper(s.site_code) = upper(t);
    RETURN r;
  ELSIF p_target = 'task' THEN
    IF position(':' IN t) = 0 THEN RETURN NULL; END IF;
    SELECT count(*), min(ti.id::text)::uuid INTO n, r FROM public.task_instances ti JOIN public.sites s ON s.id = ti.site_id JOIN public.task_definitions td ON td.id = ti.task_def_id
     WHERE upper(s.site_code) = upper(btrim(split_part(t, ':', 1))) AND upper(td.code) = upper(btrim(split_part(t, ':', 2)));
    RETURN CASE WHEN n = 1 THEN r END;
  ELSIF p_target = 'record' THEN
    IF coalesce(p_number_field, '') = '' OR p_register IS NULL THEN RETURN NULL; END IF;
    SELECT count(*), min(rr.entity_id::text)::uuid INTO n, r FROM public.register_records rr
     WHERE rr.register_key = p_register AND rr.is_current AND upper(rr.data ->> p_number_field) = upper(t);
    RETURN CASE WHEN n = 1 THEN r END;
  END IF;
  RETURN NULL;
END $$;
-- owners and grants, the house pattern: the definer role owns, PUBLIC is shut out, the app role executes.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['custom_link_json(text, text, uuid)', 'custom_link_resolve(text, text, text, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['custom_link_json(text, text, uuid)', 'custom_link_resolve(text, text, text, text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
