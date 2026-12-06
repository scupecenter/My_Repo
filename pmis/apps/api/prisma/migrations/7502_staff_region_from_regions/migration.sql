-- 7502_staff_region_from_regions (STAFF-CHECK-GENERICISATION, master row 1126; the follow-up the RN-1 note of migration 0948 names):
-- the staff registry home region stops carrying a hard-coded list of its own and is checked against the regions table, the one list
-- that Registers > Lists edits (N-109, migration 0840). Stored values do not change: `region` stays the region code ('Tripoli',
-- 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha' for the seeded seven) or 'All', and a region added in Lists is valid here at
-- once. The code match is case-insensitive because the seeded codes are upper-case in regions.code while the registry keeps the
-- contract casing. The reads return the generic display names of migration 0948 next to the stored code: people_staff_card and
-- people_staff_json add region_name_en and region_name_ar (null for 'All' or a code with no regions row). Additive and idempotent
-- (CREATE OR REPLACE; the constraint is dropped and re-added with the same name); no table, grant or permission change.
--
--   1. staff_region_ok: the one check, shared by the table constraint and the write door
--   2. staff_registry_region_check re-expressed through staff_region_ok
--   3. people_save_staff: the region branch of the validator through staff_region_ok
--   4. people_staff_card and people_staff_json: region_name_en / region_name_ar from the regions table
--   5. ownership and rights

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The one check
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.staff_region_ok(p_region text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_region = 'All' OR EXISTS (SELECT 1 FROM public.regions r WHERE lower(r.code) = lower(p_region));
$$;
COMMENT ON FUNCTION public.staff_region_ok(text) IS '7502: the one region list of the staff registry: All, or the code of a row of the regions table, case-insensitive (the seeded codes are upper-case, the registry keeps the contract casing). Shared by staff_registry_region_check and the people_save_staff validator, so the list follows Registers > Lists (N-109). Read-only door by the established convention (owner pmis_definer, EXECUTE granted, no table grant).';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The table constraint through the check
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.staff_registry DROP CONSTRAINT staff_registry_region_check;
ALTER TABLE public.staff_registry ADD CONSTRAINT staff_registry_region_check CHECK (public.staff_region_ok(region));
COMMENT ON COLUMN public.staff_registry.region IS '0142/7502: the home region, for display only; it never limits who sees the row (assignments do, B3). All, or the code of a regions row (staff_region_ok, case-insensitive); the reads add the generic display names (0948) as region_name_en and region_name_ar.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The write door
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION people_save_staff(p_employee_id text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.staff_registry%ROWTYPE; n public.staff_registry%ROWTYPE; errs jsonb := '[]'::jsonb; k text; v jsonb; before_ jsonb; after_ jsonb; hf text[];
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit edits the staff registry.'));
  END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_employee_id IS NULL OR p_employee_id !~ '^[0-9]{4}$' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This employee ID is not in the staff registry.'));
  END IF;
  SELECT * INTO s FROM public.staff_registry WHERE employee_id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This employee ID is not in the staff registry.')); END IF;

  IF char_length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of 3 to 1000 characters is required.'));
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'Give at least one field to change.'));
    p_patch := '{}'::jsonb;
  END IF;
  n := s;
  FOR k, v IN SELECT * FROM jsonb_each(p_patch) LOOP
    CASE k
      WHEN 'employee_id' THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/employee_id', 'code', 'read_only', 'message', 'The employee ID cannot change: deactivate the row and add a new one.'));
      WHEN 'name_en', 'name_ar', 'position' THEN
        IF jsonb_typeof(v) <> 'string' OR char_length(btrim(v #>> '{}')) NOT BETWEEN (k = 'position')::int * -1 + 2 AND 200 THEN   -- position 1, names 2
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/' || k, 'code', 'invalid', 'message',
            CASE WHEN k = 'position' THEN 'A position of 1 to 200 characters.' ELSE 'A name of 2 to 200 characters.' END));
        ELSIF k = 'name_en' THEN n.name_en := btrim(v #>> '{}');
        ELSIF k = 'name_ar' THEN n.name_ar := btrim(v #>> '{}');
        ELSE n.position := btrim(v #>> '{}');
        END IF;
      WHEN 'email' THEN
        IF jsonb_typeof(v) <> 'string' OR char_length(btrim(v #>> '{}')) > 254 OR btrim(v #>> '{}') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/email', 'code', 'invalid', 'message', 'A valid email address.'));
        ELSE n.email := btrim(v #>> '{}');
        END IF;
      WHEN 'phone' THEN
        IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') !~ '^\+218 9[0-9] [0-9]{3} [0-9]{4}$' THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/phone', 'code', 'invalid', 'message', 'The registry format is +218 9X XXX XXXX.'));
        ELSE n.phone := v #>> '{}';
        END IF;
      WHEN 'team' THEN
        IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') NOT IN ('cw', 'te', 'both', 'none') THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid', 'message', 'One of cw, te, both, none.'));
        ELSE n.team := v #>> '{}';
        END IF;
      WHEN 'region' THEN
        IF jsonb_typeof(v) <> 'string' OR NOT public.staff_region_ok(v #>> '{}') THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/region', 'code', 'invalid', 'message', 'One of the regions, or All.'));
        ELSE n.region := v #>> '{}';
        END IF;
      WHEN 'main_role', 'notes' THEN
        IF jsonb_typeof(v) = 'null' THEN
          IF k = 'main_role' THEN n.main_role := NULL; ELSE n.notes := NULL; END IF;
        ELSIF jsonb_typeof(v) <> 'string' OR char_length(v #>> '{}') > 200 + (k = 'notes')::int * 1800 THEN   -- notes 2000, main role 200
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/' || k, 'code', 'invalid', 'message', 'Text, or null.'));
        ELSIF k = 'main_role' THEN n.main_role := nullif(btrim(v #>> '{}'), '');
        ELSE n.notes := nullif(btrim(v #>> '{}'), '');
        END IF;
      WHEN 'hidden_fields' THEN
        IF jsonb_typeof(v) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' NOT IN ('email', 'phone')) THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/hidden_fields', 'code', 'invalid', 'message', 'A list of email and phone.'));
        ELSE
          SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') INTO hf FROM jsonb_array_elements_text(v) x;
          n.hidden_fields := hf;
        END IF;
      ELSE
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/' || left(k, 60), 'code', 'unknown_field', 'message', 'This field does not exist or cannot be changed here.'));
    END CASE;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_version IS NOT NULL AND p_version <> s.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The registry row changed since you read it. Reload and try again.'));
  END IF;
  IF lower(n.email) <> lower(s.email) AND EXISTS (SELECT 1 FROM public.staff_registry o WHERE lower(o.email) = lower(n.email) AND o.employee_id <> s.employee_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another registry row has this email.'));
  END IF;
  IF n.phone <> s.phone AND EXISTS (SELECT 1 FROM public.staff_registry o WHERE o.phone = n.phone AND o.employee_id <> s.employee_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another registry row has this phone.'));
  END IF;
  IF (n.name_en, n.name_ar, n.email, n.phone, n.position, n.team, n.main_role, n.region, n.notes, n.hidden_fields)
     IS NOT DISTINCT FROM (s.name_en, s.name_ar, s.email, s.phone, s.position, s.team, s.main_role, s.region, s.notes, s.hidden_fields) THEN
    RETURN public.people_staff_json(s.employee_id);   -- nothing changes: no new version, no audit row
  END IF;
  before_ := public.people_staff_json(s.employee_id) - 'linked_user' - 'updated_by' - 'updated_at';
  UPDATE public.staff_registry SET name_en = n.name_en, name_ar = n.name_ar, email = n.email, phone = n.phone, position = n.position, team = n.team,
         main_role = n.main_role, region = n.region, notes = n.notes, hidden_fields = n.hidden_fields,
         version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE employee_id = s.employee_id;
  after_ := public.people_staff_json(s.employee_id) - 'linked_user' - 'updated_by' - 'updated_at';
  PERFORM public.log_audit_write(CASE WHEN n.hidden_fields IS DISTINCT FROM s.hidden_fields
                                       AND (n.name_en, n.name_ar, n.email, n.phone, n.position, n.team, n.main_role, n.region, n.notes)
                                           IS NOT DISTINCT FROM (s.name_en, s.name_ar, s.email, s.phone, s.position, s.team, s.main_role, s.region, s.notes)
                                  THEN 'staff_registry.fields_hidden' ELSE 'staff_registry.updated' END,
    'staff_registry', s.employee_id, before_, after_, btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
  RETURN public.people_staff_json(s.employee_id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The reads return the display names
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION people_staff_card(p_employee_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.staff_registry%ROWTYPE; adm boolean; see_email boolean; see_phone boolean; hidden text[] := '{}';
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
  RETURN jsonb_build_object('employee_id', s.employee_id, 'name_en', s.name_en, 'name_ar', s.name_ar, 'position', s.position, 'team', s.team,
    'region', s.region, 'status', s.status,
    'region_name_en', (SELECT r.name_en FROM public.regions r WHERE lower(r.code) = lower(s.region) ORDER BY r.id LIMIT 1),
    'region_name_ar', (SELECT r.name_ar FROM public.regions r WHERE lower(r.code) = lower(s.region) ORDER BY r.id LIMIT 1),
    'email', CASE WHEN see_email THEN to_jsonb(s.email) ELSE 'null'::jsonb END,
    'phone', CASE WHEN see_phone THEN to_jsonb(s.phone) ELSE 'null'::jsonb END,
    'hidden_fields', to_jsonb(hidden), 'version', s.version);
END $$;
CREATE OR REPLACE FUNCTION people_staff_json(p_employee_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
      'employee_id', s.employee_id, 'name_en', s.name_en, 'name_ar', s.name_ar, 'email', s.email, 'phone', s.phone, 'position', s.position,
      'team', s.team, 'region', s.region, 'status', s.status, 'hidden_fields', to_jsonb(s.hidden_fields), 'version', s.version,
      'region_name_en', (SELECT r.name_en FROM public.regions r WHERE lower(r.code) = lower(s.region) ORDER BY r.id LIMIT 1),
      'region_name_ar', (SELECT r.name_ar FROM public.regions r WHERE lower(r.code) = lower(s.region) ORDER BY r.id LIMIT 1),
      'updated_at', s.updated_at,
      'updated_by', CASE WHEN ub.id IS NOT NULL THEN jsonb_build_object('id', ub.id, 'display_name', ub.display_name, 'employee_id', nullif(btrim(ub.employee_id), '')) END))
    || jsonb_build_object('main_role', s.main_role, 'notes', s.notes,
      'linked_user', (SELECT jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', u.employee_id)
                      FROM public.users u WHERE u.employee_id = s.employee_id AND u.purged_at IS NULL ORDER BY u.deleted_at NULLS FIRST LIMIT 1))
  FROM public.staff_registry s LEFT JOIN public.users ub ON ub.id = s.updated_by
  WHERE s.employee_id = p_employee_id
$$;
-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Ownership and rights (the 0142 pattern; the re-created functions keep their owner and grants)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER FUNCTION public.staff_region_ok(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.staff_region_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.staff_region_ok(text) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.staff_region_ok(text) TO pmis_app';
  END IF;
END $$;
