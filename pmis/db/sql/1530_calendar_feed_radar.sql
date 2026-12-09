-- 1530_calendar_feed_radar: item 13 (feed from radar), the personal calendar feed reads the expiry radar list (setting expiry.radar, 0360) instead of one hard-coded kind per register.
-- Mirror: apps/api/prisma/migrations/1530_calendar_feed_radar/migration.sql (kept byte-identical in db/sql/1530_calendar_feed_radar.sql).
--
-- Additive, OFF by default. One more switch in ui.features calendar_feed: expiry_radar (false). While it is off the feed is byte-for-byte what 1444 gives.
--   * When it is on, every register listed in expiry.radar (and only while expiry.radar.enabled is not false) adds one dated line per record: the date field named in the setting.
--     A register added to the radar in Settings reaches the feed with no new migration. The kind label of the line is the register's own name (register_definitions.name_en).
--   * Own rows only, the same rule as the dlp_end kind of 1444: the current, approved version of a record the person created, OR a record where a person field named in the optional "mine" list of that register's radar
--     entry (for example ["custodian"]) holds the person. That list is the single "mine" rule per register, edited with the radar setting (existing writer), empty by default. It only
--     ever narrows to the signed-in person's own id, it never shows another person's rows and adds no table, grant or policy.
--   * Registers that already have a dedicated kind (warranty_dlp = dlp_end, tools_equipment = tool_calibration, permits_hse = permit_expiry of 0600) are skipped, so a person never gets the same date twice.
--   * Each line carries only the site code, the register name and the field code, as before. No link, no record text.
--   * No new table, endpoint or grant. ui_features_seed(), ui_features_validate(jsonb) and calendar_feed_events(text) are patched in place, idempotently (the 1444 pattern).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  add_sql text := $blk$    UNION ALL
    SELECT jsonb_build_object('uid', 'radar-' || r.id::text, 'kind', 'expiry_radar', 'date', r.data->>(e.value->>'field'), 'site_code', coalesce(s.site_code, ''), 'title', left(coalesce(d.name_en, r.register_key), 80), 'code', left(e.value->>'field', 40))
    FROM public.settings st
    CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(st.value->'registers') = 'object' THEN st.value->'registers' ELSE '{}'::jsonb END) e
    JOIN public.register_records r ON r.register_key = e.key AND r.is_current AND r.state = 'approved'
      AND (r.created_by = v_user OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.value->'mine') = 'array' THEN e.value->'mine' ELSE '[]'::jsonb END) mf WHERE mf ~ '^[a-z][a-z0-9_]{0,40}$' AND r.data->>mf = v_user::text))
    LEFT JOIN public.register_definitions d ON d.register_key = r.register_key
    LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('expiry_radar') AND st.key = 'expiry.radar' AND coalesce((st.value->>'enabled')::boolean, true)
      AND jsonb_typeof(e.value) = 'object' AND coalesce(e.value->>'field', '') ~ '^[a-z][a-z0-9_]{0,40}$' AND e.key NOT IN ('warranty_dlp', 'tools_equipment', 'permits_hse')
      AND r.data->>(e.value->>'field') ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'issue-' || r.id::text, 'kind', 'issue_due', 'date', r.data->>'due_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Issue due', 'code', left(coalesce(r.data->>'issue_no', ''), 60))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('issue_due') AND r.register_key = 'issues' AND r.is_current AND r.created_by = v_user
      AND r.data->>'due_date' ~ '^\d{4}-\d{2}-\d{2}$' AND coalesce(r.data->>'resolution_date', '') = ''
    UNION ALL
    SELECT jsonb_build_object('uid', 'inv-' || r.id::text, 'kind', 'invoice_due', 'date', r.data->>'due_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Invoice due', 'code', left(coalesce(r.data->>'invoice_no', ''), 60))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('invoice_due') AND r.register_key = 'invoices' AND r.is_current AND r.created_by = v_user
      AND r.data->>'due_date' ~ '^\d{4}-\d{2}-\d{2}$' AND coalesce(r.data->>'paid_date', '') = ''
    UNION ALL
    SELECT jsonb_build_object('uid', 'deliv-' || r.id::text, 'kind', 'deliverable_due', 'date', r.data->>'due_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Deliverable due', 'code', left(coalesce(r.data->>'deliverable_no', ''), 60))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('deliverable_due') AND r.register_key = 'deliverables' AND r.is_current AND r.created_by = v_user
      AND r.data->>'due_date' ~ '^\d{4}-\d{2}-\d{2}$' AND coalesce(r.data->>'accepted_date', '') = ''
$blk$;
  marker text := E'  ) q;\n  RETURN v_out;';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"expiry_radar"' IN def) = 0 THEN
    IF position('"pm_due": false}' IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch (apply 1444 first)'; END IF;
    EXECUTE replace(def, '"pm_due": false}', '"pm_due": false, "expiry_radar": false, "issue_due": false, "invoice_due": false, "deliverable_due": false}');
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''expiry_radar''' IN def) = 0 THEN
    IF position('''pm_due'') THEN' IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed key list to patch (apply 1444 first)'; END IF;
    EXECUTE replace(def, '''pm_due'') THEN', '''pm_due'', ''expiry_radar'', ''issue_due'', ''invoice_due'', ''deliverable_due'') THEN');
  END IF;

  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position('''expiry_radar''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no subquery end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

-- One line for a maintenance schedule that is tied to a Tools & Equipment record: when the schedule's register is tools_equipment and its data names an
-- equipment_no that the person holds (custodian) with the same next due date, the calibration line already covers it, so the pm_due line is not repeated.
-- Only that pm_due branch is patched (idempotent, an error when the anchor is missing). Nothing is written and no grant changes.
DO $$
DECLARE
  def text;
  anchor text := $a$coalesce((sc->>'active')::boolean, true) AND sc->>'next_due' ~ '^\d{4}-\d{2}-\d{2}$'$a$;
  extra text := $a$
      AND NOT (public.calendar_feed_kind_on('tool_calibration') AND coalesce(sc->>'register_key', '') = 'tools_equipment' AND coalesce(sc->'data'->>'equipment_no', '') <> ''
        AND EXISTS (SELECT 1 FROM public.register_records q WHERE q.register_key = 'tools_equipment' AND q.is_current AND q.data->>'custodian' = v_user::text
          AND q.data->>'equipment_no' = sc->'data'->>'equipment_no' AND q.data->>'next_due_date' = sc->>'next_due'))$a$;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position($a$sc->'data'->>'equipment_no'$a$ IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no pm_due branch to patch (apply 1444 first)'; END IF;
    EXECUTE replace(def, anchor, anchor || extra);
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
GRANT SELECT ON register_definitions TO pmis_definer;

-- In-app timeline (WH-13): the same dated lines as the feed, read by the signed-in person with no secret link. A new definer read, calendar_feed_events_me(),
-- is made from the current text of calendar_feed_events(text) (every kind and switch above included): only the token lookup is replaced by the signed-in
-- person (app_actor()), and it does not touch last_read_at. Own rows only, the same predicates as the feed. No table, no write. EXECUTE is granted to the app role.
DO $$
DECLARE
  def text;
  s1 int; e1 int;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  s1 := position('  IF p_hash IS NULL' IN def);
  e1 := position('read_count = read_count + 1 WHERE user_id = v_user;' IN def);
  IF s1 = 0 OR e1 = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no token block to replace'; END IF;
  e1 := e1 + length('read_count = read_count + 1 WHERE user_id = v_user;');
  def := substr(def, 1, s1 - 1)
      || E'  v_user := public.app_actor();\n  IF v_user IS NULL THEN RETURN NULL; END IF;'
      || substr(def, e1 + 1);
  def := replace(def, 'public.calendar_feed_events(p_hash text)', 'public.calendar_feed_events_me()');
  EXECUTE def;
END $$;
ALTER FUNCTION calendar_feed_events_me() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION calendar_feed_events_me() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION calendar_feed_events_me() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION calendar_feed_events_me() TO pmis_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_feed_radar_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'calendar_feed.expiry_radar added, off', 'feed', 'radar registers as one generic kind, own rows only'),
        'item 13 (feed from radar) (migration 1530): the personal calendar feed reads the expiry radar list. Off by default. (migration 1530).');
