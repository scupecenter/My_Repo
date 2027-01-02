-- 202701021720_inbox_triage_options (work item UX-2): the Inbox triage (Done, Later, grouping, keys) is set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   triage {keys, later, group, bulk_confirm} - the Inbox keys on or off, what Later snoozes to (tomorrow, next_sunday, in_a_week) and the default grouping (none, record, kind); defaults true, tomorrow, none, 20 (a bulk action on more items than bulk_confirm asks for a confirmation first).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/202701021720_inbox_triage_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"triage": {"keys": true, "later": "tomorrow", "group": "none", "bulk_confirm": 20}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''triage''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'triage';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/triage', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('keys', 'later', 'group', 'bulk_confirm') THEN errs := errs || public.reg_err_item('/sections/triage/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'keys' IS NOT NULL AND jsonb_typeof(s -> 'keys') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/triage/keys', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'later' IS NOT NULL AND (jsonb_typeof(s -> 'later') IS DISTINCT FROM 'string' OR (s ->> 'later') NOT IN ('tomorrow', 'next_sunday', 'in_a_week')) THEN
        errs := errs || public.reg_err_item('/sections/triage/later', 'invalid', 'tomorrow, next_sunday or in_a_week.');
      END IF;
      IF s -> 'bulk_confirm' IS NOT NULL AND (jsonb_typeof(s -> 'bulk_confirm') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'bulk_confirm') ~ '^[0-9]{1,3}$' THEN (s ->> 'bulk_confirm')::int NOT BETWEEN 2 AND 500 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/triage/bulk_confirm', 'out_of_range', 'A whole number from 2 to 500.');
      END IF;
      IF s -> 'group' IS NOT NULL AND (jsonb_typeof(s -> 'group') IS DISTINCT FROM 'string' OR (s ->> 'group') NOT IN ('none', 'record', 'kind')) THEN
        errs := errs || public.reg_err_item('/sections/triage/group', 'invalid', 'none, record or kind.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"triage"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/triage' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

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
VALUES ('triage_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section triage added to ui.features'),
        'The Inbox triage is configurable in Settings (migration 0945, UX-2, contract 0.15.945).');
