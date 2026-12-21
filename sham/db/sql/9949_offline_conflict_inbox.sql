-- 9949_offline_conflict_inbox: the offline conflict inbox completion (PLATREV-29). Nine optional
--   keys in the section "field_pwa" of ui.features (Settings > Screens > Field mode):
--   conflict_enabled (boolean, default false), conflict_auto_merge (boolean, default false),
--   conflict_manual_fields / conflict_attachment_fields (arrays of field codes, default []),
--   conflict_keep_both (boolean, default true), conflict_notify_owner (boolean, default true),
--   conflict_max_retries (0-50, default 5), conflict_backoff_base_seconds (1-86400, default 30),
--   conflict_backoff_cap_seconds (1-604800, default 1800). While conflict_enabled is off the
--   Field queue offers no conflict resolution and nothing is overwritten, exactly as before.
--   A stored section without the keys stays valid and takes the defaults. No table, no
--   permission change. The stored text of ui_features_seed() and ui_features_validate() is
--   patched IN PLACE and idempotently (never rebuilt from an old base), so every section
--   added by other migrations stays.
-- Mirror: db/sql/9949_offline_conflict_inbox.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"distance_unit": "km"}';
  seed_add text := '"distance_unit": "km", "conflict_enabled": false, "conflict_auto_merge": false, "conflict_manual_fields": [], "conflict_attachment_fields": [], "conflict_keep_both": true, "conflict_notify_owner": true, "conflict_max_retries": 5, "conflict_backoff_base_seconds": 30, "conflict_backoff_cap_seconds": 1800}';
  list_marker text := '''show_distance'', ''distance_unit'')';
  list_add text := '''show_distance'', ''distance_unit'', ''conflict_enabled'', ''conflict_auto_merge'', ''conflict_manual_fields'', ''conflict_attachment_fields'', ''conflict_keep_both'', ''conflict_notify_owner'', ''conflict_max_retries'', ''conflict_backoff_base_seconds'', ''conflict_backoff_cap_seconds'')';
  block_marker text := E'      IF jsonb_typeof(s -> ''enabled'') IS DISTINCT FROM ''boolean'' THEN\n        errs := errs || public.reg_err_item(''/sections/field_pwa/enabled'', ''invalid'', ''true or false.''); END IF;';
  block_add text := $blk$      IF (s -> 'conflict_enabled') IS NOT NULL AND jsonb_typeof(s -> 'conflict_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'conflict_auto_merge') IS NOT NULL AND jsonb_typeof(s -> 'conflict_auto_merge') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_auto_merge', 'invalid', 'true or false.'); END IF;
      IF (s -> 'conflict_keep_both') IS NOT NULL AND jsonb_typeof(s -> 'conflict_keep_both') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_keep_both', 'invalid', 'true or false.'); END IF;
      IF (s -> 'conflict_notify_owner') IS NOT NULL AND jsonb_typeof(s -> 'conflict_notify_owner') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_notify_owner', 'invalid', 'true or false.'); END IF;
      IF (s -> 'conflict_manual_fields') IS NOT NULL AND (jsonb_typeof(s -> 'conflict_manual_fields') <> 'array' OR jsonb_array_length(s -> 'conflict_manual_fields') > 200 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'conflict_manual_fields') e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') > 200)) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_manual_fields', 'invalid', 'A list of up to 200 field codes.'); END IF;
      IF (s -> 'conflict_attachment_fields') IS NOT NULL AND (jsonb_typeof(s -> 'conflict_attachment_fields') <> 'array' OR jsonb_array_length(s -> 'conflict_attachment_fields') > 200 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'conflict_attachment_fields') e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') > 200)) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_attachment_fields', 'invalid', 'A list of up to 200 field codes.'); END IF;
      IF (s -> 'conflict_max_retries') IS NOT NULL AND (jsonb_typeof(s -> 'conflict_max_retries') <> 'number' OR (s ->> 'conflict_max_retries') !~ '^[0-9]+$' OR (s ->> 'conflict_max_retries')::integer > 50) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_max_retries', 'invalid', 'A whole number from 0 to 50.'); END IF;
      IF (s -> 'conflict_backoff_base_seconds') IS NOT NULL AND (jsonb_typeof(s -> 'conflict_backoff_base_seconds') <> 'number' OR (s ->> 'conflict_backoff_base_seconds') !~ '^[0-9]+$' OR (s ->> 'conflict_backoff_base_seconds')::integer < 1 OR (s ->> 'conflict_backoff_base_seconds')::integer > 86400) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_backoff_base_seconds', 'invalid', 'A whole number of seconds from 1 to 86400.'); END IF;
      IF (s -> 'conflict_backoff_cap_seconds') IS NOT NULL AND (jsonb_typeof(s -> 'conflict_backoff_cap_seconds') <> 'number' OR (s ->> 'conflict_backoff_cap_seconds') !~ '^[0-9]+$' OR (s ->> 'conflict_backoff_cap_seconds')::integer < 1 OR (s ->> 'conflict_backoff_cap_seconds')::integer > 604800) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/conflict_backoff_cap_seconds', 'invalid', 'A whole number of seconds from 1 to 604800.'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('conflict_enabled' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('conflict_enabled' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa switch check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('offline_conflict_inbox_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'conflict_* keys added to section field_pwa', 'conflict_enabled', false),
        'Offline conflict inbox settings, off by default (migration 9949, contract 0.15.9949).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
