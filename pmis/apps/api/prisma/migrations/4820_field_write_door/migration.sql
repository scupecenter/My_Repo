-- 4820_field_write_door (contract 0.15.4820, U-27 write door, step 1): one door for saving a field definition or a list value, by owner. Mirror: apps/api/prisma/migrations/4820_field_write_door/migration.sql (kept identical).
--
-- Additive. No table or data move, no permission key, no role, no access widening, and no change to field permissions. The door only routes to the doors that exist
-- (admin_save_field for the entity fields, admin_save_list_value for catalogue lists); their own right check, reason, version check and audit run unchanged inside them.
--   field_save(owner_kind, id, input, reason, version): an entity owner kind (FieldEntityType: site, milestone, gate, task_instance, ...) goes to admin_save_field.
--     owner_kind 'register' is refused here: register fields have no write door yet (they are seeded and read through the register definition screens); that is the next step.
--   list_value_save(list_ref, id, patch, reason, version): 'catalogue:<code>' goes to admin_save_list_value. 'field:<id>' is refused here, its values are saved inside admin_save_field.
--   Field permissions (visible_to_role_ids, editable_by_role_ids) are refused here: they keep their existing door only, unchanged.
-- An unknown kind or list reference is refused (deny by default).
CREATE OR REPLACE FUNCTION field_save(p_owner_kind text, p_id uuid, p_input jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_owner_kind IS NULL OR p_owner_kind NOT IN (SELECT e.enumlabel FROM pg_catalog.pg_enum e JOIN pg_catalog.pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'FieldEntityType') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_kind', 'not_in_list', 'This owner has no field write door yet.')));
  END IF;
  -- the owner kind must be the field's own, and who may see or edit a field is not changed through this door (field permissions keep their existing door only)
  IF p_input IS NOT NULL AND jsonb_typeof(p_input) = 'object' AND (p_input ? 'visible_to_role_ids' OR p_input ? 'editable_by_role_ids') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/input', 'not_allowed', 'Field permissions are not saved through this door.')));
  END IF;
  IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.field_definitions d WHERE d.id = p_id AND d.entity_type::text = p_owner_kind) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such field for this owner.'));
  END IF;
  IF p_id IS NULL AND coalesce(p_input ->> 'entity_type', '') <> p_owner_kind THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/input/entity_type', 'invalid', 'The entity type must be the owner kind.')));
  END IF;
  RETURN public.admin_save_field(p_id, p_input, p_reason, p_version);
END $$;

CREATE OR REPLACE FUNCTION list_value_save(p_list_ref text, p_id uuid, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_list_ref IS NULL OR p_list_ref !~ '^catalogue:[A-Za-z][A-Za-z0-9_]{0,59}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/list_ref', 'not_in_list', 'This list has no value write door yet.')));
  END IF;
  RETURN public.admin_save_list_value(substr(p_list_ref, 11), p_id, p_patch, p_reason, p_version);
END $$;

DO $$
BEGIN
  ALTER FUNCTION field_save(text, uuid, jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION list_value_save(text, uuid, jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION field_save(text, uuid, jsonb, text, integer), list_value_save(text, uuid, jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION field_save(text, uuid, jsonb, text, integer), list_value_save(text, uuid, jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION field_save(text, uuid, jsonb, text, integer), list_value_save(text, uuid, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
