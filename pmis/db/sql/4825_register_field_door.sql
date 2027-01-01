-- 4825_register_field_door (contract 0.15.4825, U-27 write door, step 2): the register owner of field_save. Mirror: apps/api/prisma/migrations/4825_register_field_door/migration.sql (kept identical).
--
-- Additive. No table or data move, no permission key, no role, no access widening, no change to field permissions. 4820 refused owner 'register' because it believed no
-- register field door existed; one does (admin_reg_field_save, with admin_reg_field_delete and admin_reg_fields_order). This door only routes to them; their own right
-- check (fields), reason, version check, derived/lock rules and audit run unchanged inside them.
--   register_field_save(register, code, create, patch, reason, version, confirm_conversion): admin_reg_field_save.
--   register_field_delete(register, code, reason, version): admin_reg_field_delete.   register_fields_order(register, codes, reason): admin_reg_fields_order.
-- A call without an actor is refused. Field permissions are not part of register fields and are not touched.
CREATE OR REPLACE FUNCTION register_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL, p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_patch IS NOT NULL AND jsonb_typeof(p_patch) = 'object' AND (p_patch ? 'visible_to_role_ids' OR p_patch ? 'editable_by_role_ids') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/patch', 'not_allowed', 'Field permissions are not saved through this door.')));
  END IF;
  RETURN public.admin_reg_field_save(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
END $$;

CREATE OR REPLACE FUNCTION register_field_delete(p_register text, p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.admin_reg_field_delete(p_register, p_code, p_reason, p_version);
END $$;

CREATE OR REPLACE FUNCTION register_fields_order(p_register text, p_codes text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.admin_reg_fields_order(p_register, p_codes, p_reason);
END $$;

DO $$
BEGIN
  ALTER FUNCTION register_field_save(text, text, boolean, jsonb, text, integer, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION register_field_delete(text, text, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION register_fields_order(text, text[], text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_field_save(text, text, boolean, jsonb, text, integer, boolean), register_field_delete(text, text, text, integer), register_fields_order(text, text[], text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION register_field_save(text, text, boolean, jsonb, text, integer, boolean), register_field_delete(text, text, text, integer), register_fields_order(text, text[], text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_field_save(text, text, boolean, jsonb, text, integer, boolean), register_field_delete(text, text, text, integer), register_fields_order(text, text[], text) TO pmis_app;
  END IF;
END $$;
