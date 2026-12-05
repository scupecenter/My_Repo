-- 4120_absence_assignment_warnings: TRG-PROP-5 (triggers review 2026-12-02, gap C.5, decision E.3): an absence warns when a task, a
-- daily plan row or a booking is assigned to the absent person. Advisory only: nothing is blocked, nothing is saved differently.
-- Mirror: apps/api/prisma/migrations/4120_absence_assignment_warnings/migration.sql (kept byte-identical in db/sql/4120_absence_assignment_warnings.sql).
--
-- Additive, off by default, no new table.
--   * ui.features gains the section assignment_warnings with one switch, absence (false). ui_features_seed() and
--     ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 1444 pattern); the setting is still written only
--     through admin_set_ui_features (existing guard, reason, If-Match, audit). No new setting routine and no new grant.
--   * assignment_warning_on(text) is an internal helper (definer only, no grant to the application role), like calendar_feed_kind_on (1444).
--   * absence_assignment_warnings(user, from, to): the absence warnings for a proposed assignment of one person over one day or a
--     range. Read only. When the switch is off the answer is {enabled: false, warnings: []}. An absence is warned about only when
--     the caller may already read it through rsn_visible_absences (139: own, or the people the caller leads) - the same dates the
--     reassignment screen already shows; an assigner who may not read the person's absences gets an empty list, never the dates.
--     Each warning is {kind: 'absent', from_date, to_date, overlap_from, overlap_to, message}. Mirrors the read-only advisory
--     shape of register_save_warnings (1626).

CREATE OR REPLACE FUNCTION assignment_warning_on(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'assignment_warnings', p_kind])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

DO $$
DECLARE
  def text;
  seed_marker text := '"calendar_feed": {';
  seed_add text := '"assignment_warnings": {"absence": false}, ';
  list_marker text := '''field_pwa'', ''calendar_feed'', ';
  list_add text := '''field_pwa'', ''calendar_feed'', ''assignment_warnings'', ';
  block_marker text := E'  s := p_sections -> ''calendar_feed'';';
  block_add text := $blk$  s := p_sections -> 'assignment_warnings';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/assignment_warnings', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('absence') THEN errs := errs || public.reg_err_item('/sections/assignment_warnings/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/assignment_warnings/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"assignment_warnings"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/assignment_warnings' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- The warnings of one proposed assignment. p_from / p_to may be null: a null end means one day, both null mean today.
CREATE OR REPLACE FUNCTION absence_assignment_warnings(p_user uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  out jsonb := '[]'::jsonb;
  f date := coalesce(p_from, p_to, public.cal_today());
  t date := coalesce(p_to, p_from, public.cal_today());
  ab record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.assignment_warning_on('absence') OR p_user IS NULL THEN
    RETURN jsonb_build_object('enabled', public.assignment_warning_on('absence'), 'warnings', '[]'::jsonb);
  END IF;
  FOR ab IN SELECT v.from_date, v.to_date FROM public.rsn_visible_absences() v
             WHERE v.user_id = p_user AND v.from_date <= t AND v.to_date >= f
             ORDER BY v.from_date LOOP
    out := out || jsonb_build_array(jsonb_build_object(
      'kind', 'absent', 'from_date', ab.from_date, 'to_date', ab.to_date,
      'overlap_from', greatest(ab.from_date, f), 'overlap_to', least(ab.to_date, t),
      'message', 'The person is absent from ' || ab.from_date::text || ' to ' || ab.to_date::text || '; this assignment overlaps.'));
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'warnings', out);
END $$;

DO $$
BEGIN
  ALTER FUNCTION assignment_warning_on(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION assignment_warning_on(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION assignment_warning_on(text) TO pmis_definer;
  ALTER FUNCTION absence_assignment_warnings(uuid, date, date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION absence_assignment_warnings(uuid, date, date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION absence_assignment_warnings(uuid, date, date) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION absence_assignment_warnings(uuid, date, date) TO pmis_app;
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
VALUES ('absence_assignment_warnings_applied', 'settings', NULL,
        jsonb_build_object('ui_features', 'section assignment_warnings added to ui.features, absence off'),
        'TRG-PROP-5 (migration 4120): an absence warns at assignment (task, daily plan row, booking); advisory only, off by default in Settings > Interface. (migration 4120, contract 0.15.4120).');
