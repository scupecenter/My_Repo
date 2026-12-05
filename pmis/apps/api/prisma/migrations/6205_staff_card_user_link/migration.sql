-- 6205 (ML-08): people_staff_card also returns the linked user account, only to the registry administrators (people_staff_can_admin: the account pages are theirs) (users.employee_id = staff_registry.employee_id, never-purged
-- accounts only). Read-only join on a unique key both sides already store; visibility rules and the audit/who-viewed behaviour are unchanged.
CREATE OR REPLACE FUNCTION people_staff_card(p_employee_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.staff_registry%ROWTYPE; adm boolean; see_email boolean; see_phone boolean; hidden text[] := '{}'; uid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_employee_id IS NULL OR p_employee_id !~ '^[0-9]{4}$' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This employee ID is not in the staff registry.'));
  END IF;
  SELECT * INTO s FROM public.staff_registry WHERE employee_id = p_employee_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This employee ID is not in the staff registry.')); END IF;
  adm := public.people_staff_can_admin();
  see_email := public.people_staff_sees(a, adm, 'email', s.hidden_fields);
  see_phone := public.people_staff_sees(a, adm, 'phone', s.hidden_fields);
  IF NOT see_email THEN hidden := hidden || 'email'::text; END IF;
  IF NOT see_phone THEN hidden := hidden || 'phone'::text; END IF;
  IF adm THEN SELECT u.id INTO uid FROM public.users u WHERE u.employee_id = p_employee_id AND u.purged_at IS NULL; END IF;
  RETURN jsonb_build_object('employee_id', s.employee_id, 'name_en', s.name_en, 'name_ar', s.name_ar, 'position', s.position, 'team', s.team,
    'region', s.region, 'status', s.status,
    'email', CASE WHEN see_email THEN to_jsonb(s.email) ELSE 'null'::jsonb END,
    'phone', CASE WHEN see_phone THEN to_jsonb(s.phone) ELSE 'null'::jsonb END,
    'user_id', to_jsonb(uid),
    'hidden_fields', to_jsonb(hidden), 'version', s.version);
END $$;
