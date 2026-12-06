-- 4130_calendar_feed_more_kinds: links and relations gap 14, five more kinds of dated lines in the personal calendar feed (0600, 1444), each one OFF by default and switched on in Settings > Interface.
-- Mirror: db/sql/4130_calendar_feed_more_kinds.sql (kept byte-identical).
--
-- Additive. Nothing changes for a person who has not turned their own feed on, and no kind appears until an administrator switches it on. No table, no column, no grant, no permission key.
--   * ui.features, section calendar_feed, gets five more switches, all false: contract_end, lease_end, absence, acceptance_test, deliverable_due.
--     ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 1444 pattern); the setting is still written only through admin_set_ui_features.
--   * calendar_feed_events(text) is patched in place: one UNION ALL branch per kind, each guarded by calendar_feed_kind_on(kind). Same signature, owner and grants.
--   * Own rows only: contract_end = Contractors company records the person created (contract_end); lease_end = Site Acquisition rows the person created (lease_expiry_date);
--     absence = the person's own absences (absences.user_id, from the first day; absences that ended more than 30 days ago are left out);
--     acceptance_test = GECOL rows the person created (aat_acceptance_date); deliverable_due = Deliverables the person created, not yet accepted (due_date).
--   * Each line carries only the site code, a fixed title and a short code, as before. No link, no note text, no record text beyond the short code.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"deliverable_due"' IN def) = 0 THEN
    IF position('"pm_due": false}' IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, '"pm_due": false}', '"pm_due": false, "contract_end": false, "lease_end": false, "absence": false, "acceptance_test": false, "deliverable_due": false}');
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''deliverable_due''' IN def) = 0 THEN
    IF position('''pm_due'')' IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed key list to patch'; END IF;
    EXECUTE replace(def, '''pm_due'')', '''pm_due'', ''contract_end'', ''lease_end'', ''absence'', ''acceptance_test'', ''deliverable_due'')');
  END IF;
END $$;

DO $$
DECLARE
  def text;
  marker text := E'  ) q;\n  RETURN v_out;';
  add_sql text := $blk$    UNION ALL
    SELECT jsonb_build_object('uid', 'contract-' || r.id::text, 'kind', 'contract_end', 'date', r.data->>'contract_end', 'site_code', '', 'title', 'Contract ends', 'code', left(coalesce(r.data->>'contractor_name', ''), 60))
    FROM public.register_records r
    WHERE public.calendar_feed_kind_on('contract_end') AND r.register_key = 'contractors' AND r.record_type = 'company' AND r.is_current AND r.state <> 'voided' AND r.created_by = v_user
      AND r.data->>'contract_end' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'lease-' || r.id::text, 'kind', 'lease_end', 'date', r.data->>'lease_expiry_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Lease expires', 'code', '')
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('lease_end') AND r.register_key = 'acquisition' AND r.is_current AND r.state <> 'voided' AND r.created_by = v_user
      AND r.data->>'lease_expiry_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'absence-' || a.id::text, 'kind', 'absence', 'date', to_char(a.from_date, 'YYYY-MM-DD'), 'site_code', '', 'title', 'Absence starts', 'code', a.kind || ' until ' || to_char(a.to_date, 'YYYY-MM-DD'))
    FROM public.absences a
    WHERE public.calendar_feed_kind_on('absence') AND a.user_id = v_user AND a.to_date >= CURRENT_DATE - 30
    UNION ALL
    SELECT jsonb_build_object('uid', 'aat-' || r.id::text, 'kind', 'acceptance_test', 'date', r.data->>'aat_acceptance_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Acceptance test', 'code', '')
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('acceptance_test') AND r.register_key = 'gecol' AND r.is_current AND r.state <> 'voided' AND r.created_by = v_user
      AND r.data->>'aat_acceptance_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'deliv-' || r.id::text, 'kind', 'deliverable_due', 'date', r.data->>'due_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Deliverable due', 'code', left(coalesce(r.data->>'deliverable_no', ''), 60))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('deliverable_due') AND r.register_key = 'deliverables' AND r.is_current AND r.state <> 'voided' AND r.created_by = v_user
      AND coalesce(r.data->>'accepted_date', '') = '' AND r.data->>'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
$blk$;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position('calendar_feed_kind_on(''deliverable_due'')' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no subquery end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)', 'calendar_feed_events(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
