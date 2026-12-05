-- 4118_calendar_feed_end_kinds: TRG-PROP-4 follow-up of the triggers review (gap C.6, TRG-PROP-6): contract end, lease end and absence join the
-- personal calendar feed (0600, more kinds 1444), each one OFF by default and switched on in Settings > Interface.
-- Mirror: apps/api/prisma/migrations/4118_calendar_feed_end_kinds/migration.sql (kept byte-identical in db/sql/4118_calendar_feed_end_kinds.sql).
--
-- Additive. Nothing changes for a person who has not turned their own feed on, and no kind appears until an administrator switches it on.
--   * The calendar_feed section of ui.features gains three switches, all false: contract_end, lease_end, absence. ui_features_seed() and
--     ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 1444 pattern); the setting is still written only through
--     admin_set_ui_features (existing guard, reason, If-Match, audit). No new setting routine and no new grant.
--   * calendar_feed_events(text) is patched in place: one UNION ALL branch per kind, each guarded by calendar_feed_kind_on(kind). Same signature,
--     owner and grants.
--   * Own rows only, nothing about anybody else: contract_end = Contractors rows the person created (contract_end); lease_end = Acquisition rows
--     the person created (lease_expiry_date); absence = the person's own absences (from_date).
--   * Each line carries only the site code, a fixed title and a short code, as before. No link, no attendee list, no record text.

DO $$
DECLARE
  def text;
  seed_marker text := '"calendar_feed": {';
  seed_add text := '"calendar_feed": {"contract_end": false, "lease_end": false, "absence": false, ';
  old_list text := '''dlp_end'', ''tool_calibration'', ''meeting'', ''field_trip'', ''vehicle_due'', ''pm_due''';
  new_list text := '''dlp_end'', ''tool_calibration'', ''meeting'', ''field_trip'', ''vehicle_due'', ''pm_due'', ''contract_end'', ''lease_end'', ''absence''';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"contract_end"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position(new_list IN def) = 0 THEN
    IF position(old_list IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed key list to patch'; END IF;
    EXECUTE replace(def, old_list, new_list);
  END IF;
END $$;

-- The feed read: one UNION ALL branch per kind, added before the end of the subquery (patched in place, idempotent, an error when the anchor is missing).
DO $$
DECLARE
  def text;
  marker text := E'  ) q;\n  RETURN v_out;';
  add_sql text := $blk$    UNION ALL
    SELECT jsonb_build_object('uid', 'ctr-' || r.id::text, 'kind', 'contract_end', 'date', r.data->>'contract_end', 'site_code', coalesce(s.site_code, ''), 'title', 'Contract ends', 'code', coalesce(r.data->>'contractor_name', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('contract_end') AND r.register_key = 'contractors' AND r.is_current AND r.created_by = v_user AND r.data->>'contract_end' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'lease-' || r.id::text, 'kind', 'lease_end', 'date', r.data->>'lease_expiry_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Lease ends', 'code', coalesce(r.data->>'contract_no', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('lease_end') AND r.register_key = 'acquisition' AND r.is_current AND r.created_by = v_user AND r.data->>'lease_expiry_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'abs-' || a.id::text, 'kind', 'absence', 'date', a.from_date::text, 'site_code', '', 'title', 'Absence starts', 'code', '')
    FROM public.absences a
    WHERE public.calendar_feed_kind_on('absence') AND a.user_id = v_user
$blk$;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position('''abs-''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no subquery end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)', 'calendar_feed_events(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_feed_end_kinds_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'calendar_feed gains contract_end, lease_end, absence', 'feed', 'three optional kinds in calendar_feed_events'),
        'TRG-PROP-6 (migration 4118): contract end, lease end and absence in the personal calendar feed, off by default, own rows only. (migration 4118, contract 0.15.4118).');
