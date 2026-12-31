-- DOM-04: activation packs, gate presets, content library and vendor SLA
-- were unreachable from the application. Their tables carry forced RLS
-- whose only policy is rls_seed_write (or no grant at all for
-- vendor_sla_rules), while the API read/wrote them directly as sham_app:
-- lists came back empty and saves were refused, even for System Admin.
-- These SECURITY DEFINER doors are the only way in; the service calls them
-- and never touches the tables directly again.

CREATE OR REPLACE FUNCTION public.activation_packs_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
             'description_en', p.description_en, 'description_ar', p.description_ar,
             'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
                        'setting_key', i.setting_key, 'target_value', i.target_value,
                        'sort_order', i.sort_order) ORDER BY i.sort_order, i.setting_key)
                      FROM public.activation_pack_items i WHERE i.pack_code = p.code), '[]'::jsonb))
           ORDER BY p.code)
      FROM public.activation_packs p WHERE p.is_active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_runs_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.activation_pack_runs ORDER BY created_at DESC LIMIT 200) r),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_presets_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'code', g.code, 'name_en', g.name_en, 'name_ar', g.name_ar, 'gates', g.gates)
           ORDER BY g.code)
      FROM public.pmo_gate_presets g), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.vendor_sla_rules_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.vendor_sla_rules ORDER BY created_at DESC LIMIT 200) r),
    '[]'::jsonb));
END $$;

-- Content library save: admin only, optimistic version check on update,
-- audit row for every save. p_reason is required by the caller.
CREATE OR REPLACE FUNCTION public.pmo_content_save(p_body jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_id uuid := nullif(p_body ->> 'id', '')::uuid;
  v_version integer := nullif(p_body ->> 'row_version', '')::integer;
  r public.pmo_content_library;
  before_row jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.app_actor_is_admin() THEN
    RAISE EXCEPTION 'content library is admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_body ->> 'kind' NOT IN ('prompt', 'letter', 'minutes', 'report_text', 'mistakes_guide') THEN
    RAISE EXCEPTION 'kind is not a content kind' USING ERRCODE = 'check_violation';
  END IF;
  IF v_id IS NOT NULL THEN
    SELECT to_jsonb(c) INTO before_row FROM public.pmo_content_library c WHERE c.id = v_id;
    IF before_row IS NULL THEN
      RAISE EXCEPTION 'content item not found' USING ERRCODE = 'no_data_found';
    END IF;
    UPDATE public.pmo_content_library SET
      kind = p_body ->> 'kind',
      title_en = p_body ->> 'title_en', title_ar = p_body ->> 'title_ar',
      body_en = coalesce(p_body ->> 'body_en', ''), body_ar = coalesce(p_body ->> 'body_ar', ''),
      variables = coalesce(ARRAY(SELECT jsonb_array_elements_text(p_body -> 'variables')), '{}'),
      is_archived = coalesce((p_body ->> 'is_archived')::boolean, false),
      row_version = row_version + 1, updated_at = now()
     WHERE id = v_id AND (v_version IS NULL OR row_version = v_version)
     RETURNING * INTO r;
    IF r.id IS NULL THEN
      RAISE EXCEPTION 'content item changed since it was read' USING ERRCODE = 'serialization_failure';
    END IF;
  ELSE
    INSERT INTO public.pmo_content_library
      (kind, title_en, title_ar, body_en, body_ar, variables, is_archived, created_by)
    VALUES (p_body ->> 'kind', p_body ->> 'title_en', p_body ->> 'title_ar',
            coalesce(p_body ->> 'body_en', ''), coalesce(p_body ->> 'body_ar', ''),
            coalesce(ARRAY(SELECT jsonb_array_elements_text(p_body -> 'variables')), '{}'),
            coalesce((p_body ->> 'is_archived')::boolean, false), v_actor)
    RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('pmo_content_save', 'pmo_content_library', r.id::text,
    before_row, to_jsonb(r), nullif(p_reason, ''));
  RETURN to_jsonb(r);
END $$;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.activation_packs_json()',
    'public.activation_pack_runs_json()',
    'public.pmo_gate_presets_json()',
    'public.vendor_sla_rules_json()',
    'public.pmo_content_save(jsonb, text)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', fn);
    END IF;
  END LOOP;
END $$;

-- DOM-04 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['activation_pack_runs_json','activation_packs_json','pmo_content_save','pmo_gate_presets_json','vendor_sla_rules_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['activation_packs_json','activation_pack_runs_json','pmo_gate_presets_json','vendor_sla_rules_json','pmo_content_save'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
