-- 3911_notify_resolvers (U-03 step 2, stacked after ENG-24 / 3030): notify_admins(), the one call that notifies the System Admins.
-- Mirror: db/sql/3911_notify_resolvers.sql (kept byte-identical).
--
-- Reused, not rebuilt (ENG-24, 3030): notify_admin_ids() is THE admin set (active, not break-glass, not deleted) and notify() / notify_emit() are the
-- writer, so the policy gate (0530), the personal layer (0583) and the notifications.module switch apply as they do for every producer. Added, one
-- function: notify_admins(event, entity, entity_id, title, body, link) = notify() to notify_admin_ids(). Same validation as notify().
-- No table, no RLS, no permission key. EXECUTE only (listed in the pull request).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION notify_admins(p_event text, p_entity text, p_entity_id uuid, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: a signed-in actor only (a writer).
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'notify_admins: sign in or actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.notify(p_event, p_entity, p_entity_id, ARRAY(SELECT public.notify_admin_ids()), p_title, p_body, p_link);
END $$;

DO $$
BEGIN
  ALTER FUNCTION notify_admins(text,text,uuid,text,text,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION notify_admins(text,text,uuid,text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notify_admins(text,text,uuid,text,text,text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notify_admins(text,text,uuid,text,text,text) TO pmis_app;
  END IF;
END $$;
