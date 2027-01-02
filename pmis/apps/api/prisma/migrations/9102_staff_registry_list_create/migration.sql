-- 9102 (GAP2-16): the staff registry's admin list and create doors. 0142 built the registry, the card, the visibility settings and the row edit;
-- the contract also names a list (GET /staff-registry) and a create (POST /staff-registry), which had no functions and no routes. An administrator
-- (System Admin or an all-regions users.edit holder, the same people_staff_can_admin() as every registry door) could not see the registry as a
-- whole or add a person without SQL. No table changes; the two new functions reuse the 0142 checks word for word.
--
--   people_staff_list(q, team, region, status, limit, cursor)   GET /staff-registry: the full rows (an administrator reads them anyway), paged
--   people_create_staff(row, reason)                            POST /staff-registry: one row, validated, duplicates 409, audited
--
-- WHO: both doors check people_staff_can_admin() inside; create also needs the step-up and a reason, as people_save_staff does. No permission key
-- is added and none is changed.

-- GET /staff-registry: the rows the caller may administer. q matches the ID, either name, the email or the phone (case-blind, contains);
-- team, region and status filter exactly. Ordered by employee_id; cursor is an offset, as the other registry lists do.
CREATE OR REPLACE FUNCTION people_staff_list(p_q text, p_team text, p_region text, p_status text, p_limit integer, p_cursor integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 200); off int := greatest(coalesce(p_cursor, 0), 0);
        q text := replace(replace(replace(lower(btrim(coalesce(p_q, ''))), '\', '\\'), '%', '\%'), '_', '\_'); total int;
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit reads the staff registry.'));
  END IF;
  SELECT count(*) INTO total FROM public.staff_registry s
   WHERE (q = '' OR lower(s.employee_id || ' ' || s.name_en || ' ' || s.name_ar || ' ' || s.email || ' ' || s.phone) LIKE '%' || q || '%' ESCAPE '\')
     AND (p_team IS NULL OR s.team = p_team) AND (p_region IS NULL OR s.region = p_region) AND (p_status IS NULL OR s.status = p_status);
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(public.people_staff_json(s.employee_id) ORDER BY s.employee_id)
                       FROM (SELECT s2.employee_id FROM public.staff_registry s2
                             WHERE (q = '' OR lower(s2.employee_id || ' ' || s2.name_en || ' ' || s2.name_ar || ' ' || s2.email || ' ' || s2.phone) LIKE '%' || q || '%' ESCAPE '\')
                               AND (p_team IS NULL OR s2.team = p_team) AND (p_region IS NULL OR s2.region = p_region) AND (p_status IS NULL OR s2.status = p_status)
                             ORDER BY s2.employee_id OFFSET off LIMIT lim) s), '[]'::jsonb),
    'page', jsonb_build_object('limit', lim, 'next_cursor', CASE WHEN off + lim < total THEN to_jsonb((off + lim)::text) ELSE 'null'::jsonb END, 'total', total));
END $$;

-- POST /staff-registry: one new row. The same field checks as people_save_staff; a used ID, email (case-blind) or phone is 409 duplicate.
-- Status starts active; hidden_fields may be given at create (contract StaffMemberInput) and changes afterwards through people_save_staff.
CREATE OR REPLACE FUNCTION people_create_staff(p_row jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eid text := btrim(coalesce(p_row ->> 'employee_id', '')); errs jsonb := '[]'::jsonb; after_ jsonb;
        v_name_en text := btrim(coalesce(p_row ->> 'name_en', '')); v_name_ar text := btrim(coalesce(p_row ->> 'name_ar', ''));
        v_email text := btrim(coalesce(p_row ->> 'email', '')); v_phone text := coalesce(p_row ->> 'phone', '');
        v_position text := btrim(coalesce(p_row ->> 'position', '')); v_team text := coalesce(p_row ->> 'team', 'none');
        v_region text := coalesce(p_row ->> 'region', ''); v_main_role text := nullif(btrim(coalesce(p_row ->> 'main_role', '')), '');
        v_notes text := nullif(btrim(coalesce(p_row ->> 'notes', '')), '');
        v_hidden text[] := coalesce((SELECT array_agg(DISTINCT x) FROM jsonb_array_elements_text(coalesce(p_row -> 'hidden_fields', '[]'::jsonb)) x), '{}');
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit edits the staff registry.'));
  END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of 3 to 1000 characters is required.'));
  END IF;
  IF eid !~ '^[0-9]{4}$' THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/employee_id', 'code', 'invalid', 'message', 'Four digits.'));
  ELSIF EXISTS (SELECT 1 FROM public.staff_registry o WHERE o.employee_id = eid) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another registry row has this employee ID.'));
  END IF;
  IF char_length(v_name_en) NOT BETWEEN 2 AND 200 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/name_en', 'code', 'invalid', 'message', 'A name of 2 to 200 characters.')); END IF;
  IF char_length(v_name_ar) NOT BETWEEN 2 AND 200 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/name_ar', 'code', 'invalid', 'message', 'A name of 2 to 200 characters.')); END IF;
  IF char_length(v_position) NOT BETWEEN 1 AND 200 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/position', 'code', 'invalid', 'message', 'A position of 1 to 200 characters.')); END IF;
  IF char_length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/email', 'code', 'invalid', 'message', 'A valid email address.'));
  ELSIF EXISTS (SELECT 1 FROM public.staff_registry o WHERE lower(o.email) = lower(v_email)) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another registry row has this email.'));
  END IF;
  IF v_phone !~ '^\+218 9[0-9] [0-9]{3} [0-9]{4}$' THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/phone', 'code', 'invalid', 'message', 'The registry format is +218 9X XXX XXXX.'));
  ELSIF EXISTS (SELECT 1 FROM public.staff_registry o WHERE o.phone = v_phone) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another registry row has this phone.'));
  END IF;
  IF v_team NOT IN ('cw', 'te', 'both', 'none') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid', 'message', 'One of cw, te, both, none.')); END IF;
  IF v_region NOT IN ('Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/region', 'code', 'invalid', 'message', 'One of the 7 regions, or All.')); END IF;
  IF v_main_role IS NOT NULL AND char_length(v_main_role) > 200 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/main_role', 'code', 'invalid', 'message', 'Text of up to 200 characters, or empty.')); END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 2000 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/notes', 'code', 'invalid', 'message', 'Text of up to 2000 characters, or empty.')); END IF;
  IF v_hidden <@ ARRAY['email', 'phone'] = false THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/hidden_fields', 'code', 'invalid', 'message', 'Only email and phone can be hidden.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  INSERT INTO public.staff_registry (employee_id, name_en, name_ar, email, phone, position, team, main_role, region, status, notes, hidden_fields, updated_by)
  VALUES (eid, v_name_en, v_name_ar, v_email, v_phone, v_position, v_team, v_main_role, v_region, 'active', v_notes, v_hidden, public.app_actor());
  after_ := public.people_staff_json(eid) - 'linked_user' - 'updated_by' - 'updated_at';
  PERFORM public.log_audit_write('staff_registry.created', 'staff_registry', eid, 'null'::jsonb, after_, btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
  RETURN public.people_staff_json(eid);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['people_staff_list(text, text, text, text, integer, integer)', 'people_create_staff(jsonb, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
