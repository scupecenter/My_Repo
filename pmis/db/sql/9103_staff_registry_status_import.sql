-- 9103 (GAP2-16 completion): deactivate / reactivate and the TPL-STAFF import doors of the staff registry.
-- 0142 built the registry, card, visibility and edit; 9102 added list and create. The contract also names
-- POST /staff-registry/{employee_id}/deactivate|reactivate (people_set_staff_status) and
-- POST /staff-registry/import (TPL-STAFF), which had no functions and no routes. Bulk deactivation reuses
-- the single door per row in the API (per-row savepoints), so no bulk function is added.
--
-- WHO: both doors check people_staff_can_admin() inside (System Admin or an all-regions users.edit holder,
-- the same administrator as every registry door) and need the step-up and a reason. No permission key, role,
-- grant or RLS change; no table change. Rows are deactivated, never deleted.
--
-- Deactivation also ends sign-in: the API disables the linked account through idm_set_user_status and revokes
-- its sessions in the same transaction. This door refuses the last active System Admin, the actor's own row
-- and the break-glass account, so the registry can never be used around those guards. Reactivation is
-- registry-only: a linked account is re-enabled through Users, never silently resurrected here.
--
-- Import is two-phase on one door: p_apply=false returns the diff preview (new / changed / unchanged / error)
-- and writes nothing; p_apply=true applies the valid rows only (error rows stay listed), leaves rows absent
-- from the file untouched, audits every applied row and one batch summary (staff_registry.imported).

CREATE OR REPLACE FUNCTION people_set_staff_status(p_employee_id text, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.staff_registry%ROWTYPE; linked record; before_ jsonb; after_ jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit edits the staff registry.'));
  END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('staff_registry_status'));
  IF p_status NOT IN ('active', 'inactive') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'One of active, inactive.'));
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of 3 to 1000 characters is required.'));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT * INTO s FROM public.staff_registry WHERE employee_id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This employee ID is not in the staff registry.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> s.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The row changed since you read it. Reload and try again.'));
  END IF;
  SELECT u.id, u.status::text AS status, u.deleted_at, u.is_break_glass INTO linked
    FROM public.users u
   WHERE u.employee_id = s.employee_id AND u.purged_at IS NULL
   ORDER BY u.deleted_at NULLS FIRST LIMIT 1;
  IF p_status = 'inactive' AND linked.id IS NOT NULL THEN
    IF linked.id = public.app_actor() THEN
      PERFORM public.wf_err('self_beneficiary', jsonb_build_object('detail', 'You cannot deactivate your own registry row.'));
    END IF;
    IF linked.is_break_glass THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The break-glass account cannot be deactivated from the staff registry.'));
    END IF;
    IF linked.status = 'active' AND public.app_user_is_system_admin(linked.id) AND NOT EXISTS (
      SELECT 1 FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users u ON u.id = gm.user_id AND u.status = 'active'
       WHERE u.id <> linked.id) THEN
      PERFORM public.wf_err('last_admin', jsonb_build_object('detail', 'At least one active System Admin must remain.'));
    END IF;
  END IF;
  IF s.status = p_status THEN
    RETURN jsonb_build_object('member', public.people_staff_json(s.employee_id), 'changed', false,
      'linked_user', CASE WHEN linked.id IS NULL THEN 'null'::jsonb ELSE jsonb_build_object(
        'id', linked.id, 'status', linked.status, 'deleted_at', linked.deleted_at, 'is_break_glass', linked.is_break_glass) END);
  END IF;
  before_ := public.people_staff_json(s.employee_id) - 'linked_user' - 'updated_by' - 'updated_at';
  UPDATE public.staff_registry
     SET status = p_status, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE employee_id = s.employee_id;
  after_ := public.people_staff_json(s.employee_id) - 'linked_user' - 'updated_by' - 'updated_at';
  PERFORM public.log_audit_write(
    CASE WHEN p_status = 'inactive' THEN 'staff_registry.deactivated' ELSE 'staff_registry.reactivated' END,
    'staff_registry', s.employee_id, before_, after_, btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
  RETURN jsonb_build_object('member', public.people_staff_json(s.employee_id), 'changed', true,
    'linked_user', CASE WHEN linked.id IS NULL THEN 'null'::jsonb ELSE jsonb_build_object(
      'id', linked.id, 'status', linked.status, 'deleted_at', linked.deleted_at, 'is_break_glass', linked.is_break_glass) END);
END $$;

-- TPL-STAFF import: p_rows is the parsed sheet (one object per data row, with row_no). Preview (p_apply=false)
-- classifies every row and writes nothing. Apply writes the valid rows only; a status change of an existing
-- row is an error row (deactivate/reactivate are their own audited doors, with the sign-in cascade), while a
-- new row may start inactive. Duplicate IDs/emails/phones inside the file and conflicts with another row
-- are error rows; the first occurrence wins. Absent rows are untouched.
CREATE OR REPLACE FUNCTION people_import_staff(p_rows jsonb, p_reason text, p_apply boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; cur public.staff_registry%ROWTYPE; row_errs jsonb; action text; batch_id uuid := gen_random_uuid();
        seen_ids text[] := '{}'; seen_emails text[] := '{}'; seen_phones text[] := '{}';
        out_rows jsonb := '[]'::jsonb; n_new int := 0; n_changed int := 0; n_unchanged int := 0; n_error int := 0;
        eid text; v_name_en text; v_name_ar text; v_email text; v_phone text; v_position text; v_team text;
        v_region text; v_status text; v_main_role text; v_notes text; before_ jsonb; after_ jsonb;
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit imports the staff registry.'));
  END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_apply AND char_length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of 3 to 1000 characters is required.'))));
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/file', 'code', 'required', 'message', 'The file has no data rows.'))));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('staff_registry_import'));
  -- Lock every existing row the file names, in ID order, so a concurrent edit cannot slip between preview and apply.
  PERFORM 1 FROM public.staff_registry s
   WHERE s.employee_id IN (SELECT DISTINCT x ->> 'employee_id' FROM jsonb_array_elements(p_rows) x)
   ORDER BY s.employee_id FOR UPDATE;
  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    row_errs := '[]'::jsonb; action := NULL;
    eid := btrim(coalesce(r ->> 'employee_id', ''));
    v_name_en := btrim(coalesce(r ->> 'name_en', '')); v_name_ar := btrim(coalesce(r ->> 'name_ar', ''));
    v_email := btrim(coalesce(r ->> 'email', '')); v_phone := coalesce(r ->> 'phone', '');
    v_position := btrim(coalesce(r ->> 'position', '')); v_team := coalesce(nullif(lower(btrim(coalesce(r ->> 'team', ''))), ''), 'none');
    v_region := btrim(coalesce(r ->> 'region', '')); v_status := coalesce(nullif(lower(btrim(coalesce(r ->> 'status', ''))), ''), 'active');
    v_main_role := nullif(btrim(coalesce(r ->> 'main_role', '')), '');
    v_notes := nullif(btrim(coalesce(r ->> 'notes', '')), '');
    IF eid !~ '^[0-9]{4}$' THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'employee_id', 'code', 'invalid', 'message', 'Four digits.'));
    ELSIF eid = ANY (seen_ids) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'employee_id', 'code', 'duplicate_in_file', 'message', 'This employee ID appears more than once in the file.'));
    END IF;
    IF char_length(v_name_en) NOT BETWEEN 2 AND 200 THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'name_en', 'code', 'invalid', 'message', 'A name of 2 to 200 characters.')); END IF;
    IF char_length(v_name_ar) NOT BETWEEN 2 AND 200 THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'name_ar', 'code', 'invalid', 'message', 'A name of 2 to 200 characters.')); END IF;
    IF char_length(v_position) NOT BETWEEN 1 AND 200 THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'position', 'code', 'invalid', 'message', 'A position of 1 to 200 characters.')); END IF;
    IF char_length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'email', 'code', 'invalid', 'message', 'A valid email address.'));
    ELSIF lower(v_email) = ANY (seen_emails) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'email', 'code', 'duplicate_in_file', 'message', 'This email appears more than once in the file.'));
    ELSIF EXISTS (SELECT 1 FROM public.staff_registry o WHERE lower(o.email) = lower(v_email) AND o.employee_id <> eid) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'email', 'code', 'duplicate', 'message', 'Another registry row has this email.'));
    END IF;
    IF v_phone !~ '^\+218 9[0-9] [0-9]{3} [0-9]{4}$' THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'phone', 'code', 'invalid', 'message', 'The registry format is +218 9X XXX XXXX.'));
    ELSIF v_phone = ANY (seen_phones) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'phone', 'code', 'duplicate_in_file', 'message', 'This phone appears more than once in the file.'));
    ELSIF EXISTS (SELECT 1 FROM public.staff_registry o WHERE o.phone = v_phone AND o.employee_id <> eid) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'phone', 'code', 'duplicate', 'message', 'Another registry row has this phone.'));
    END IF;
    IF v_team NOT IN ('cw', 'te', 'both', 'none') THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'team', 'code', 'invalid', 'message', 'One of cw, te, both, none.')); END IF;
    IF v_region NOT IN ('Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All') THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'region', 'code', 'invalid', 'message', 'One of the 7 regions, or All.')); END IF;
    IF v_status NOT IN ('active', 'inactive') THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'status', 'code', 'invalid', 'message', 'One of active, inactive.')); END IF;
    IF v_main_role IS NOT NULL AND char_length(v_main_role) > 200 THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'main_role', 'code', 'invalid', 'message', 'Text of up to 200 characters, or empty.')); END IF;
    IF v_notes IS NOT NULL AND char_length(v_notes) > 2000 THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'notes', 'code', 'invalid', 'message', 'Text of up to 2000 characters, or empty.')); END IF;
    seen_ids := seen_ids || eid; seen_emails := seen_emails || lower(v_email); seen_phones := seen_phones || v_phone;
    SELECT * INTO cur FROM public.staff_registry WHERE employee_id = eid;
    IF jsonb_array_length(row_errs) = 0 AND FOUND AND cur.status <> v_status THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'status', 'code', 'status_change',
        'message', 'Status changes use the deactivate/reactivate actions, not the import.'));
    END IF;
    IF jsonb_array_length(row_errs) = 0 AND NOT FOUND AND v_status = 'inactive' AND EXISTS (
      SELECT 1 FROM public.users u WHERE u.employee_id = eid AND u.purged_at IS NULL AND u.deleted_at IS NULL
        AND u.status IN ('active', 'pending_assignment')) THEN
      row_errs := row_errs || jsonb_build_array(jsonb_build_object('field', 'status', 'code', 'linked_account_active',
        'message', 'This employee ID has a live account: import it active, then deactivate it with the deactivate action.'));
    END IF;
    IF jsonb_array_length(row_errs) > 0 THEN
      action := 'error'; n_error := n_error + 1;
    ELSIF NOT FOUND THEN
      action := 'new'; n_new := n_new + 1;
      IF p_apply THEN
        INSERT INTO public.staff_registry (employee_id, name_en, name_ar, email, phone, position, team, main_role, region, status, notes, updated_by)
        VALUES (eid, v_name_en, v_name_ar, v_email, v_phone, v_position, v_team, v_main_role, v_region, v_status, v_notes, public.app_actor());
        after_ := public.people_staff_json(eid) - 'linked_user' - 'updated_by' - 'updated_at';
        PERFORM public.log_audit_write('staff_registry.created', 'staff_registry', eid, 'null'::jsonb, after_,
          btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
      END IF;
    ELSIF cur.name_en = v_name_en AND cur.name_ar = v_name_ar AND lower(cur.email) = lower(v_email) AND cur.phone = v_phone
          AND cur.position = v_position AND cur.team = v_team AND cur.region = v_region
          AND coalesce(cur.main_role, '') = coalesce(v_main_role, '') AND coalesce(cur.notes, '') = coalesce(v_notes, '') THEN
      action := 'unchanged'; n_unchanged := n_unchanged + 1;
    ELSE
      action := 'changed'; n_changed := n_changed + 1;
      IF p_apply THEN
        before_ := public.people_staff_json(eid) - 'linked_user' - 'updated_by' - 'updated_at';
        UPDATE public.staff_registry SET name_en = v_name_en, name_ar = v_name_ar, email = v_email, phone = v_phone,
               position = v_position, team = v_team, main_role = v_main_role, region = v_region, notes = v_notes,
               version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
         WHERE employee_id = eid;
        after_ := public.people_staff_json(eid) - 'linked_user' - 'updated_by' - 'updated_at';
        PERFORM public.log_audit_write('staff_registry.updated', 'staff_registry', eid, before_, after_,
          btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
      END IF;
    END IF;
    out_rows := out_rows || jsonb_build_array(jsonb_build_object(
      'row_no', coalesce((r ->> 'row_no')::int, 0), 'employee_id', eid, 'action', action, 'errors', row_errs));
  END LOOP;
  IF p_apply THEN
    PERFORM public.log_audit_write('staff_registry.imported', 'staff_registry_import', batch_id::text, 'null'::jsonb,
      jsonb_build_object('batch_id', batch_id, 'template_id', 'TPL-STAFF', 'template_version', 1,
        'new', n_new, 'changed', n_changed, 'unchanged', n_unchanged, 'error', n_error),
      btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
  END IF;
  RETURN jsonb_build_object('batch_id', CASE WHEN p_apply THEN to_jsonb(batch_id) ELSE 'null'::jsonb END,
    'applied', p_apply, 'template_id', 'TPL-STAFF', 'template_version', 1,
    'summary', jsonb_build_object('new', n_new, 'changed', n_changed, 'unchanged', n_unchanged, 'error', n_error),
    'rows', out_rows);
END $$;

-- Bulk summary audit: written through this door so on_behalf_of is people_staff_on_behalf(), as every other door.
CREATE OR REPLACE FUNCTION people_staff_bulk_audit(p_bulk_action_id uuid, p_summary jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.people_staff_can_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions holder of users.edit edits the staff registry.'));
  END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM public.log_audit_write('staff_registry.bulk_deactivated', 'bulk_action', p_bulk_action_id::text,
    'null'::jsonb, p_summary, btrim(p_reason), NULL, NULL, public.people_staff_on_behalf(), false);
END $$;

-- A registry administrator who holds users.edit through a permission profile (not a delegation) must still be
-- able to complete a deactivation: idm_set_user_status accepts that administrator only for disabling the account
-- of an already-inactive registry row (the cascade), never for arbitrary status changes. The cascade also needs the
-- step-up the staff doors already require, so the narrow door is never open without it. The privileged-user
-- ceiling and the self ban are unchanged.
CREATE OR REPLACE FUNCTION idm_set_user_status(p_user uuid, p_status "UserStatus", p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); old "UserStatus"; staff_cascade boolean := false;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_need_reason(p_reason);
  IF public.app_actor_is_admin('users', 'edit') THEN
    PERFORM public.idm_need_global('users', 'edit');
  ELSE
    staff_cascade := p_status = 'disabled' AND public.people_staff_can_admin() AND public.app_ctx_stepup() AND EXISTS (
      SELECT 1 FROM public.users u JOIN public.staff_registry s ON s.employee_id = u.employee_id
       WHERE u.id = p_user AND s.status = 'inactive');
    IF NOT staff_cascade THEN
      RAISE EXCEPTION 'System Admin or a delegation covering users.edit required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF p_user = a THEN RAISE EXCEPTION 'you cannot change your own status' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT status INTO old FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found'; END IF;
  UPDATE public.users SET status = p_status, updated_at = now() WHERE id = p_user;
  PERFORM public.idm_assert_user_change_allowed(p_user); -- post-state: privileged users (any status) are System-Admin only
  PERFORM public.idm_audit('user_status', 'user', p_user::text, jsonb_build_object('status', old), jsonb_build_object('status', p_status), p_reason);
END $$;
ALTER FUNCTION idm_set_user_status(uuid, "UserStatus", text) OWNER TO pmis_identity_owner;
-- The cascade check inside idm_set_user_status runs as pmis_identity_owner: it needs EXECUTE on the registry
-- administrator test and column SELECT on the registry status, nothing wider.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT EXECUTE ON FUNCTION people_staff_can_admin() TO pmis_identity_owner;
    GRANT SELECT (employee_id, status) ON staff_registry TO pmis_identity_owner;
  END IF;
END $$;

-- Last-admin race across doors: the deferred check takes the same advisory lock as the staff door, held to
-- commit, so a concurrent Users-door and staff-door deactivation of the last two admins cannot both pass.
CREATE OR REPLACE FUNCTION idm_last_admin_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE touched boolean := false;
BEGIN
  IF app_is_seeding() THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'group_members' THEN
    touched := EXISTS (SELECT 1 FROM groups g WHERE g.id = OLD.group_id AND g.is_system_admins);
  ELSIF TG_TABLE_NAME = 'users' THEN
    touched := OLD.status = 'active' AND NEW.status <> 'active'
               AND EXISTS (SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins WHERE gm.user_id = OLD.id);
  ELSE -- groups
    touched := OLD.is_system_admins;
  END IF;
  IF touched THEN
    PERFORM pg_advisory_xact_lock(hashtext('staff_registry_status'));
    IF NOT EXISTS (
       SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
       JOIN users u ON u.id = gm.user_id AND u.status = 'active') THEN
      RAISE EXCEPTION 'at least one active System Admin must remain' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['people_set_staff_status(text, text, text, integer)', 'people_import_staff(jsonb, text, boolean)', 'people_staff_bulk_audit(uuid, jsonb, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
