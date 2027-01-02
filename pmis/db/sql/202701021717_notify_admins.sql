-- 202701021717_notify_admins (U-03 step 2): notify_admins(), the one call that notifies the System Admins.
-- Mirror: apps/api/prisma/migrations/202701021717_notify_admins/migration.sql (kept byte-identical).
--
-- Reused, not rebuilt (ENG-24, 4919): notify_admin_ids() is THE admin set (active, not break-glass, not deleted) and notify() / notify_emit() are the
-- writer, so the policy gate (0530), the personal layer (0583) and the notifications.module switch apply as they do for every producer. Added, one
-- function: notify_admins(event, entity, entity_id, title, body, link) = notify() to notify_admin_ids(). Same validation as notify().
-- Door proof in the database (same rule as 9485): a signed-in person (app_actor()) or a signed job (app_ctx_get('job_name')); no context is refused.
-- No table, no RLS, no permission key. EXECUTE only (listed in the pull request).
CREATE OR REPLACE FUNCTION notify_admins(p_event text, p_entity text, p_entity_id uuid, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'permission denied: notify_admins needs a signed-in person or a signed job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.notify(p_event, p_entity, p_entity_id, ARRAY(SELECT public.notify_admin_ids()), p_title, p_body, p_link);
END $$;

DO $$
BEGIN
  ALTER FUNCTION notify_admins(text,text,uuid,text,text,text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION notify_admins(text,text,uuid,text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notify_admins(text,text,uuid,text,text,text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION notify_admins(text,text,uuid,text,text,text) TO sham_app;
  END IF;
END $$;
