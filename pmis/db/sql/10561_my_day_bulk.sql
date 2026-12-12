-- 10561_my_day_bulk (C5-14): bulk actions from inside the "My Day" page.
-- ui.features gains one key in the my_day section (patched in place, idempotently):
--   bulk_max_items (integer 1-200, default 50) — the most items one bulk call may carry.
-- The patch accepts the my_day section with or without the C5-13 keys (meetings_box,
-- meetings_limit), so this migration merges before or after C5-13.
-- The bulk endpoint itself (POST /me/day/bulk) needs no table: it reuses the existing
-- notification rows and writes one audit row per call (my_day_bulk). Mirror:
-- db/sql/10561_my_day_bulk.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $outer$
DECLARE
  def text;
  seed_new text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8, "bulk_max_items": 50}';
  seed_old text := '"my_day": {"enabled": true, "change_days": 3, "bulk_max_items": 50}';
  seed_new_marker text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8}';
  seed_old_marker text := '"my_day": {"enabled": true, "change_days": 3}';
  key_new_marker text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'') THEN';
  key_new_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'', ''bulk_max_items'') THEN';
  key_old_marker text := 'IF kk NOT IN (''enabled'', ''change_days'') THEN';
  key_old_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''bulk_max_items'') THEN';
  val_new_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/meetings_limit'', ''out_of_range'', ''From 1 to 24.'');';
  val_old_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/change_days'', ''out_of_range'', ''From 1 to 30 days.'');';
  val_add text := $blk$
      IF s -> 'bulk_max_items' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'bulk_max_items') IS DISTINCT FROM 'number' OR (s ->> 'bulk_max_items') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/my_day/bulk_max_items', 'invalid', 'A whole number from 1 to 200.');
        ELSIF (s ->> 'bulk_max_items')::integer < 1 OR (s ->> 'bulk_max_items')::integer > 200 THEN
          errs := errs || public.reg_err_item('/sections/my_day/bulk_max_items', 'out_of_range', 'From 1 to 200.');
        END IF;
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('bulk_max_items' IN def) = 0 THEN
    IF position(seed_new_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_new_marker, seed_new);
    ELSIF position(seed_old_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_old_marker, seed_old);
    ELSE RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch'; END IF;
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('bulk_max_items' IN def) = 0 THEN
    IF position(key_new_marker IN def) > 0 THEN
      IF position(val_new_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day meetings_limit check to patch'; END IF;
      EXECUTE replace(replace(def, key_new_marker, key_new_add), val_new_marker, val_new_marker || val_add);
    ELSIF position(key_old_marker IN def) > 0 THEN
      IF position(val_old_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days check to patch'; END IF;
      EXECUTE replace(replace(def, key_old_marker, key_old_add), val_old_marker, val_old_marker || val_add);
    ELSE RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
  END IF;
END $outer$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_bulk_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section my_day gains bulk_max_items'),
        'Bulk actions from inside the My Day page (migration 10561, C5-14, contract 0.15.10561).');

-- One notifications engine: My Day bulk is a consumer. The write lives in this door of the
-- notifications engine (own in-app rows of one kind, module/region visibility passed by the API
-- access layer, one audit row); the My Day service never updates notifications directly.
-- p_modules: [{"module":"sites","regions":null|[1,2]}] — null regions means all regions.
CREATE OR REPLACE FUNCTION public.notifications_bulk_mark(p_kind text, p_ids uuid[], p_action text, p_until timestamptz, p_modules jsonb)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); n integer;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action NOT IN ('mark_read', 'snooze') THEN PERFORM public.wfe_err1('/action', 'invalid', 'action is mark_read or snooze.'); END IF;
  IF p_action = 'snooze' AND (p_until IS NULL OR p_until <= now() OR p_until > now() + interval '1 year') THEN
    PERFORM public.wfe_err1('/until', 'out_of_range', 'Choose a later date, within one year.');
  END IF;
  UPDATE public.notifications x
     SET read_at = CASE WHEN p_action = 'mark_read' THEN coalesce(x.read_at, now()) ELSE x.read_at END,
         snoozed_until = CASE WHEN p_action = 'snooze' THEN p_until ELSE x.snoozed_until END
   WHERE x.user_id = me AND x.channel = 'in_app' AND x.kind = p_kind AND x.id = ANY(p_ids)
     AND (x.module_key IS NULL OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(coalesce(p_modules, '[]'::jsonb)) m
        WHERE m ->> 'module' = x.module_key
          AND (m -> 'regions' = 'null'::jsonb OR x.region_id IS NULL
               OR x.region_id = ANY (SELECT (e)::integer FROM jsonb_array_elements_text(m -> 'regions') e))));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('my_day_bulk', 'notification', NULL,
    NULL, jsonb_build_object('kind', p_kind, 'action', p_action, 'requested', coalesce(array_length(p_ids,1),0), 'applied', n), NULL);
  RETURN coalesce(n, 0);
END $$;
DO $$
BEGIN
  ALTER FUNCTION public.notifications_bulk_mark(text, uuid[], text, timestamptz, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.notifications_bulk_mark(text, uuid[], text, timestamptz, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.notifications_bulk_mark(text, uuid[], text, timestamptz, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.notifications_bulk_mark(text, uuid[], text, timestamptz, jsonb) TO pmis_app;
  END IF;
END $$;
