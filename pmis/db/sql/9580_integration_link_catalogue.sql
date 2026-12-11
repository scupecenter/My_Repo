-- 9580_integration_link_catalogue (contract 0.15.9580, ERP linkage PR-A part 12): the register-links catalogue doors
-- read and write the ERP columns of 9571 (link_type, erp_entity, erp_relation, direction, integrity_mode,
-- resolve_external). Same gate, same ETag, same no-delete rule; the new keys are optional everywhere, so a body
-- written for 0713 is still valid. Mirror: db/sql/9580_integration_link_catalogue.sql (kept byte-identical).
-- Additive, SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active,
                'link_type', k.link_type, 'erp_entity', k.erp_entity, 'erp_relation', k.erp_relation,
                'direction', k.direction, 'integrity_mode', k.integrity_mode, 'resolve_external', k.resolve_external)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false;
  lt text; dm text; im text; re boolean;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'array' OR jsonb_array_length(p_links) > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'invalid', 'A list of at most 300 links.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  cur := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- validate the whole list first, so a refused list changes nothing
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'invalid', 'An object.'))); END IF;
    FOREACH k IN ARRAY ARRAY['from_register', 'field', 'to_register'] LOOP
      IF coalesce(e ->> k, '') !~ '^[a-z][a-z0-9_]{0,63}$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', 'A register key or field code.')));
      END IF;
    END LOOP;
    IF (e ->> 'from_register') || '.' || (e ->> 'field') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'duplicate', 'One link per field.')));
    END IF;
    seen := seen || ((e ->> 'from_register') || '.' || (e ->> 'field'));
    -- the ERP columns, optional, validated when present
    IF e ? 'link_type' AND e ->> 'link_type' IS NOT NULL AND e ->> 'link_type' NOT IN ('one_many', 'many_one', 'parent_child') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/link_type', 'invalid', 'one_many, many_one or parent_child.')));
    END IF;
    IF e ? 'direction' AND coalesce(e ->> 'direction', 'both') NOT IN ('in', 'out', 'both') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/direction', 'invalid', 'in, out or both.')));
    END IF;
    IF e ? 'integrity_mode' AND coalesce(e ->> 'integrity_mode', 'report') NOT IN ('report', 'refuse') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/integrity_mode', 'invalid', 'report or refuse.')));
    END IF;
    FOREACH k IN ARRAY ARRAY['erp_entity', 'erp_relation'] LOOP
      IF e ->> k IS NOT NULL AND char_length(e ->> k) NOT BETWEEN 1 AND 120 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', '1-120 chars.')));
      END IF;
    END LOOP;
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      IF o.target_register <> e ->> 'to_register' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/to_register', 'builtin', 'A declared link keeps its target; switch it off instead.')));
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'from_register' AND d.kind = 'register')
       OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND d.kind = 'register') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'unknown_register', 'Both registers must exist.')));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'from_register' AND f.code = e ->> 'field' AND f.field_type = 'text') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/field', 'unknown_field', 'A text field of the source register.')));
      END IF;
    END IF;
  END LOOP;
  -- nothing is deleted: a declared link missing from the new list is refused
  IF EXISTS (SELECT 1 FROM public.register_links x WHERE NOT ((x.register_key || '.' || x.field_code) = ANY (seen))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'no_delete', 'A link is switched off, never removed.')));
  END IF;
  SELECT coalesce(max(sort_order), 0) + 10 INTO nxt FROM public.register_links;
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    lt := e ->> 'link_type'; dm := coalesce(e ->> 'direction', 'both'); im := coalesce(e ->> 'integrity_mode', 'report');
    re := coalesce((e ->> 'resolve_external')::boolean, false);
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      lt := coalesce(lt, o.link_type);
      IF NOT (e ? 'direction') THEN dm := o.direction; END IF;
      IF NOT (e ? 'integrity_mode') THEN im := o.integrity_mode; END IF;
      IF NOT (e ? 'resolve_external') THEN re := o.resolve_external; END IF;
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site),
             link_type = lt, erp_entity = coalesce(e ->> 'erp_entity', o.erp_entity), erp_relation = coalesce(e ->> 'erp_relation', o.erp_relation),
             direction = dm, integrity_mode = im, resolve_external = re, rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
             IS DISTINCT FROM
             (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site),
              lt, coalesce(e ->> 'erp_entity', o.erp_entity), coalesce(e ->> 'erp_relation', o.erp_relation), dm, im, re);
      IF FOUND THEN changed := true; END IF;
    ELSE
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order,
              link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt, lt, e ->> 'erp_entity', e ->> 'erp_relation', dm, im, re);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
