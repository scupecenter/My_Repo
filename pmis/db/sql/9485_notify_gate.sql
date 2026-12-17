-- 9485: notify() proves its caller in the database. It stays granted to pmis_app (CREATE OR REPLACE keeps the grants), but a bare
-- application session can no longer send a notification to any recipient list: the caller must be a signed-in person (app_actor())
-- or a signed job (any job; app_ctx_get('job_name') is signed-only). Tighten-only: same validation, same rows, same signature as 4919.
-- No SQL or application caller of notify() exists on main (the producers call notify_emit / notify_one); notify_admins (3911) runs under an actor.
CREATE OR REPLACE FUNCTION notify(p_event text, p_entity text, p_entity_id uuid, p_recipients uuid[], p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'permission denied: notify needs a signed-in person or a signed job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_event IS NULL OR p_event !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'bad event kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'a title is required' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.notify_emit(p_recipients, p_event, btrim(p_title), p_body, p_link, CASE WHEN p_entity = 'task' THEN p_entity_id ELSE NULL END, NULL, NULL, 'none', NULL);
END $$;
