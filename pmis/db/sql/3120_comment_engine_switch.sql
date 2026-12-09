-- 3120_comment_engine_switch: ENG-27, the on/off switch of the shared comment engine, OFF by default, switched on in Settings > Screens > Interface.
-- Mirror: db/sql/3120_comment_engine_switch.sql (kept byte-identical).
--
-- Additive. ui.features gets the section comment_engine: enabled (false). ui_features_seed() and ui_features_validate(jsonb) are patched in place and idempotently (the
-- 1076, 1444 and 1531 pattern); the setting is still written only through admin_set_ui_features (existing guard, reason, If-Match, audit). No new table, column,
-- routine or grant. While the switch is off the two legacy comment doors (wf_add_comment, reg_add_comment) run exactly as before; on, comment_post runs the one shared body.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"comment_engine": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''comment_engine'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'comment_engine';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/comment_engine', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/comment_engine/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/comment_engine/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"comment_engine"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/comment_engine' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_engine_switch_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section comment_engine added to ui.features, off'),
        'ENG-27 (migration 3120): the shared comment engine switch, off by default.');
