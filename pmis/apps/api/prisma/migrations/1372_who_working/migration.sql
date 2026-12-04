-- 1372_who_working: Who is working, batch 1 (migration 1372; spec docs/plans/specs/who-is-working.md; owner approval 2026-12-01).
-- Advisory only: nothing is locked, hidden or widened. A reader sees only people on records they could already open.
--   1. edit_presence_register(text): the register roster - the fresh editors (0345 heartbeat, 30 s, stale after 2 minutes) of the
--      records of one register, each with the record they have open, its label, since when, and away (no real activity inside the
--      presence window, the same 5 minutes as Online now; the heartbeat itself is timer traffic and never counts). Only records the
--      caller may already read (app_region_read); the caller themself is never listed.
--   2. ui.features gains the section presence {registers, record} (both default on): the per-surface switch of Settings > Screens >
--      Interface (the Settings card is batch 3). ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and
--      idempotently (the 1371 mechanism), so every section added by other migrations stays.
-- No grant, role, permission, visibility or audit change. Mirror: apps/api/prisma/migrations/1372_who_working/migration.sql (kept identical).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The register roster
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION edit_presence_register(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id,
           'display_name', u.display_name,
           'employee_id', btrim(u.employee_id),
           'record_id', r.id,
           'record_label', public.reg_label(r.id),
           'since', p.started_at,
           -- away: no real activity inside the presence window (the same 5 minutes as Online now; logs PRESENCE_MINUTES)
           'away', NOT EXISTS (SELECT 1 FROM public.user_sessions s
                               WHERE s.user_id = p.user_id AND s.revoked_at IS NULL AND s.expires_at > now()
                                 AND s.last_activity_at > now() - interval '5 minutes'))
         ORDER BY p.started_at), '[]'::jsonb)
  FROM public.record_edit_presence p
  JOIN public.register_records r ON r.id = p.entity_id AND p.entity_kind = 'record' AND r.register_key = p_key
  JOIN public.users u ON u.id = p.user_id
  WHERE p.user_id <> public.sv_actor()
    AND p.seen_at > now() - interval '2 minutes'
    AND public.app_region_read(r.is_global, r.region_id)
$$;

DO $$
BEGIN
  ALTER FUNCTION edit_presence_register(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION edit_presence_register(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION edit_presence_register(text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION edit_presence_register(text) TO pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. ui.features section presence (the 1371 patch mechanism)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"presence": {"registers": true, "record": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''presence'', ''field_pwa'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'presence';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/presence', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('registers', 'record') THEN errs := errs || public.reg_err_item('/sections/presence/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/presence/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"presence": {"registers"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/presence' IN def) = 0 THEN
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

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('who_working_b1_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section presence added to ui.features', 'presence', 'function edit_presence_register added'),
        'Who is working, batch 1 (migration 1372): the register roster of the edit presence and the per-surface switch of Settings > Screens > Interface. Advisory only, default on. (migration 1372, contract 0.15.1372).');
