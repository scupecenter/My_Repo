-- 4134_notification_context: links and relations gap 17, an optional related-record line on a notification. Display only.
-- Mirror: db/sql/4134_notification_context.sql (kept byte-identical).
--
-- Additive and OFF by default. No table, no column, no permission key. The ui.features section notification_context gets one switch, line (false). The 1444 pattern, patched in place and idempotent.
--   * notification_context_on(): reads the switch (internal helper).
--   * The notifications list (GET /notifications) then adds `context` and `context_ar` to a notification that points at a task (site code, task) or at a register record (register, record label).
--     It reads the record through the caller's own row-level security and the module view already applied to the list, so nothing is shown that the caller may not read.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION notification_context_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'notification_context', 'line'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false));
END $$;

DO $$
DECLARE
  def text;
  seed_marker text := '"calendar_feed": {';
  seed_add text := '"notification_context": {"line": false}, ';
  list_marker text := '''calendar_feed'', ';
  list_add text := '''calendar_feed'', ''notification_context'', ';
  block_marker text := '  s := p_sections -> ''calendar_feed'';';
  block_add text := $blk$  s := p_sections -> 'notification_context';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/notification_context', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('line') THEN errs := errs || public.reg_err_item('/sections/notification_context/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/notification_context/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"notification_context"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/notification_context' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_context_on()', 'ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notification_context_on() TO pmis_app;
  END IF;
END $$;
