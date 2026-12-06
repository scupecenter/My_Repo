-- 4072_confirm_delete (contract 0.15.4072, DAY1-13): a general confirmation before deleting or cancelling important items.
-- Mirror: apps/api/prisma/migrations/4072_confirm_delete/migration.sql (kept byte-identical in db/sql/4072_confirm_delete.sql).
--
-- Additive. The guarded ui.features setting (Administration > Settings > Screens > Interface) gains the section confirm_delete:
--   * enabled (master switch, default true): when off, the web asks nothing beyond what it asked before this section existed.
--   * One switch per area, all default true: registers (register record delete and bulk delete), plans (daily-plan removals, export
--     schedules, the new-site draft), personal (dashboard templates and layout, the calendar feed, passkeys, contact-change cancels),
--     field (snag photos, the offline queue), lists (absences, checklist rows), documents (withdrawing an uploaded file from a slot).
--   * countdown_seconds (0-30, default 0 = off): for a high-risk confirmation, how long OK stays disabled before it can be pressed.
-- The setting is still written only through admin_set_ui_features (existing guard, reason, If-Match, audit). ui_features_seed() and
-- ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 1444/0863 pattern); a stored value without the section takes
-- the seed, so nothing changes until an administrator saves the section. No table, no grant, no role, no new setting routine.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"confirm_delete": {"enabled": true, "registers": true, "plans": true, "personal": true, "field": true, "lists": true, "documents": true, "countdown_seconds": 0}, ';
  list_marker text := '''records'', ''charts''';
  list_add text := '''records'', ''charts'', ''confirm_delete''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'confirm_delete';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/confirm_delete', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'registers', 'plans', 'personal', 'field', 'lists', 'documents', 'countdown_seconds') THEN errs := errs || public.reg_err_item('/sections/confirm_delete/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'countdown_seconds' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR (s ->> kk) !~ '^[0-9]+$' OR (s ->> kk)::integer > 30 THEN
            errs := errs || public.reg_err_item('/sections/confirm_delete/countdown_seconds', 'out_of_range', 'A whole number of seconds from 0 to 30.');
          END IF;
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/confirm_delete/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"confirm_delete"' IN def) = 0 THEN
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the panel seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/confirm_delete' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list anchor was found % times', n; END IF;
    n := (length(def) - length(replace(def, block_marker, ''))) / length(block_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the panel block anchor was found % times', n; END IF;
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
