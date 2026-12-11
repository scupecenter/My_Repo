-- 10040_my_day_menu_blocks (work items #944, #2304, #954; v2 M5-7): the "My Day" page (rebuild of #2304) gets its menu entry and its per-box toggles.
-- nav_item_catalogue gains `my_day` (group work, ordered after the highest work entry).
-- ui.features section my_day gains `boxes`: one show/hide toggle per box on the My Day page (six boxes plus four PMO boxes).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: db/sql/10040_my_day_menu_blocks.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
SELECT 'my_day', 'work', COALESCE(MAX(ord), 0) + 1, '10040' FROM nav_item_catalogue WHERE default_group = 'work'
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE
  def text;
  seed_old text := '"my_day": {"enabled": true, "change_days": 3}';
  seed_new text := '"my_day": {"enabled": true, "change_days": 3, "boxes": {"late": true, "due_today": true, "awaiting": true, "followed": true, "daily_plan": true, "inbox": true, "gate_decisions": true, "pmo_approvals": true, "benefit_reviews": false, "risk_escalations": false}}';
  val_marker text := '        IF kk NOT IN (''enabled'', ''change_days'') THEN errs := errs || public.reg_err_item(''/sections/my_day/'' || kk, ''unknown_key'', ''Unknown key.''); END IF;';
  val_new text := '        IF kk NOT IN (''enabled'', ''change_days'', ''boxes'') THEN errs := errs || public.reg_err_item(''/sections/my_day/'' || kk, ''unknown_key'', ''Unknown key.''); END IF;';
  cd_marker text := $cd$        ELSIF (s ->> 'change_days')::integer < 1 OR (s ->> 'change_days')::integer > 30 THEN
          errs := errs || public.reg_err_item('/sections/my_day/change_days', 'out_of_range', 'From 1 to 30 days.');
        END IF;
      END IF;$cd$;
  boxes_add text := $bx$
      IF s -> 'boxes' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'boxes') IS DISTINCT FROM 'object' THEN
          errs := errs || public.reg_err_item('/sections/my_day/boxes', 'invalid', 'An object.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'boxes') LOOP
            IF kk NOT IN ('late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'gate_decisions', 'benefit_reviews', 'risk_escalations', 'pmo_approvals') THEN errs := errs || public.reg_err_item('/sections/my_day/boxes/' || kk, 'unknown_key', 'Unknown key.'); END IF;
          END LOOP;
          FOR kk IN SELECT jsonb_object_keys(s -> 'boxes') LOOP
            IF jsonb_typeof(s -> 'boxes' -> kk) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/sections/my_day/boxes/' || kk, 'invalid', 'A boolean.'); END IF;
          END LOOP;
        END IF;
      END IF;$bx$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('my_day' IN def) = 0 THEN
    RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch';
  END IF;
  IF position(seed_new IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() my_day seed is not in the expected form'; END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/my_day/boxes' IN def) = 0 THEN
    IF position(val_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
    IF position(cd_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days block to patch'; END IF;
    EXECUTE replace(replace(def, val_marker, val_new), cd_marker, cd_marker || boxes_add);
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
VALUES ('my_day_menu_blocks_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'per-box toggles added to ui.features my_day; my_day menu entry added'),
        'The My Day page with its menu entry and per-box toggles (migration 10040, work items #944, #2304, #954, contract 0.15.10040).');
