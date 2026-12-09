-- 7114_lock_check (contract 0.15.7112, U-09 step 5): one lock check by kind. Mirror: apps/api/prisma/migrations/7114_lock_check/migration.sql (kept identical).
--
-- Additive. No table or data move, no new permission key, no role, no access widening. After the one read model (locks_open, 4814) and the one door (lock_set, 4814)
-- this is the one check: lock_check(kind, target, data, custom) sends the question to the check that already owns the kind, same answer, same error:
--   register_record -> reg_lock_check (0103; reads entity_locks since 4824), the register key read off the record.
--   wh_item, wh_movement, daily_plan, daily_plan_row -> ent_lock_check (0565).
--   site_workflow -> the site sequencing check (swl_site_locked, 0085): a site whose sequencing locks apply is locked; an Open site passes.
-- No caller changes: every existing check stays where it is and keeps its callers, so every answer is unchanged. Column locks keep their keyed checks
-- (their door by kind is the next step, with the one lock screen).
CREATE OR REPLACE FUNCTION lock_check(p_kind text, p_target uuid, p_data jsonb DEFAULT NULL, p_custom jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'register_record' THEN
    SELECT r.register_key INTO k FROM public.register_records r WHERE r.id = p_target;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/target', 'not_found', 'Unknown register record.'))); END IF;
    PERFORM public.reg_lock_check(k, p_target, p_data, p_custom);
  ELSIF p_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row') THEN
    PERFORM public.ent_lock_check(p_kind, p_target, p_data);
  ELSIF p_kind = 'site_workflow' THEN
    IF public.swl_site_locked(p_target) THEN
      PERFORM public.wf_err('site_workflow_locked', jsonb_build_object('errors', public.reg_err_item('/target', 'site_workflow_locked', 'The sequencing locks of the site apply.')));
    END IF;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock kind.')));
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION lock_check(text, uuid, jsonb, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_check(text, uuid, jsonb, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_check(text, uuid, jsonb, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lock_check(text, uuid, jsonb, jsonb) TO pmis_app;
  END IF;
END $$;
