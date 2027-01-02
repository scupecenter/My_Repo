-- 202701021709_idm_status_admin_only (P-L19): idm_set_user_status accepted people_staff_can_admin() for a cascade; it is a users.edit administrator only again
-- (the 0009 rule: System Admin or a delegation covering users.edit, global scope). The staff-deactivation cascade moves to staff_registry_disable_user.
-- CREATE OR REPLACE only (9103 is not edited). Mirror: db/sql/202701021709_idm_status_admin_only.sql (identical).

CREATE OR REPLACE FUNCTION idm_set_user_status(p_user uuid, p_status "UserStatus", p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); old "UserStatus";
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_need_reason(p_reason);
  IF public.app_actor_is_admin('users', 'edit') THEN
    PERFORM public.idm_need_global('users', 'edit');
  ELSE
    RAISE EXCEPTION 'System Admin or a delegation covering users.edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_user = a THEN RAISE EXCEPTION 'you cannot change your own status' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT status INTO old FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found'; END IF;
  UPDATE public.users SET status = p_status, updated_at = now() WHERE id = p_user;
  PERFORM public.idm_assert_user_change_allowed(p_user); -- post-state: privileged users (any status) are System-Admin only
  PERFORM public.idm_audit('user_status', 'user', p_user::text, jsonb_build_object('status', old), jsonb_build_object('status', p_status), p_reason);
END $$;
ALTER FUNCTION idm_set_user_status(uuid, "UserStatus", text) OWNER TO pmis_identity_owner;

-- The sign-in cascade of a staff deactivation gets its own narrow door, so idm_set_user_status (the general identity door) is a users.edit administrator only.
-- Same limits the cascade had in 9103: a registry administrator, the step-up, a user whose registry row is already inactive, never the caller's own account,
-- the privileged-user ceiling, and an audit row. It can only disable.
CREATE OR REPLACE FUNCTION staff_registry_disable_user(p_user uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); old "UserStatus";
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_need_reason(p_reason);
  IF NOT (public.people_staff_can_admin() AND public.app_ctx_stepup()) THEN
    RAISE EXCEPTION 'registry administrator with step-up required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_user = a THEN RAISE EXCEPTION 'you cannot change your own status' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.staff_registry s ON s.employee_id = u.employee_id WHERE u.id = p_user AND s.status = 'inactive') THEN
    RAISE EXCEPTION 'the registry row of this user is not inactive' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT status INTO old FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found'; END IF;
  UPDATE public.users SET status = 'disabled', updated_at = now() WHERE id = p_user;
  PERFORM public.idm_assert_user_change_allowed(p_user);
  PERFORM public.idm_audit('user_status', 'user', p_user::text, jsonb_build_object('status', old), jsonb_build_object('status', 'disabled'), p_reason);
END $$;
ALTER FUNCTION staff_registry_disable_user(uuid, text) OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION staff_registry_disable_user(uuid, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION staff_registry_disable_user(uuid, text) TO sham_app;
  END IF;
END $$;
