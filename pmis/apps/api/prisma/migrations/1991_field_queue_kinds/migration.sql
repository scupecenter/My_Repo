-- 1991_field_queue_kinds: which kinds of action Field mode may queue on the device besides the snag photo and submit (list item 5, offline queue kinds).
--   One additive change: one optional key in the section "field_pwa" of ui.features (Settings > Screens > Field mode): `queue_kinds`, an array of up to 20
--   lowercase snake_case names (default empty = every extra kind off). The first kind is `equipment_custody` (check-out / check-in of a Tools and Equipment
--   record, with scan); the next kinds only add names, so the check accepts any such name and the app ignores a name it does not know.
--   A stored section without the key stays valid and takes the default. No table, no permission change, no grant.
--   The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never rebuilt from an old base), so every section
--   added by other migrations stays.
-- Mirror: db/sql/1991_field_queue_kinds.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"show_distance": true, "distance_unit": "km"}';
  seed_add text := '"show_distance": true, "distance_unit": "km", "queue_kinds": []}';
  list_marker text := '''show_distance'', ''distance_unit'')';
  list_add text := '''show_distance'', ''distance_unit'', ''queue_kinds'')';
  block_marker text := E'      IF jsonb_typeof(s -> ''enabled'') IS DISTINCT FROM ''boolean'' THEN\n        errs := errs || public.reg_err_item(''/sections/field_pwa/enabled'', ''invalid'', ''true or false.''); END IF;';
  block_add text := $blk$      IF (s -> 'queue_kinds') IS NOT NULL AND (jsonb_typeof(s -> 'queue_kinds') <> 'array'
         OR jsonb_array_length(s -> 'queue_kinds') > 20
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'queue_kinds') qk
                    WHERE jsonb_typeof(qk) <> 'string' OR (qk #>> '{}') !~ '^[a-z][a-z_]{1,39}$')) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/queue_kinds', 'invalid', 'A list of up to 20 kind names (lowercase letters and _).'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('queue_kinds' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section with show_distance to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('queue_kinds' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa switch check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_queue_kinds_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'key queue_kinds added to section field_pwa', 'queue_kinds', '[]'::jsonb),
        'Field mode: kinds of action that may be queued on the device (off by default)');

-- the rewritten functions keep the owner and the grants they had (definer only, nothing for PUBLIC), as in 0846
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
