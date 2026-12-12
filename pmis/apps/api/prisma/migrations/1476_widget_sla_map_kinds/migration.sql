-- 1476_widget_sla_map_kinds (R2-5 follow-up): the widget library gets the SLA kind and the map kind.
--   measure overdue_share: the share of the OPEN matching records (state not approved or voided) whose current level has been open longer than the
--     widget's own sla_days (1 to 365, set in Settings > Dashboard, not hardcoded).
--   chart map: the sites of the matching records on the site map (at most 200 points), drawn by the API reader and the existing tile map.
-- admin_save_custom_widgets() is patched IN PLACE and idempotently. An item is stored as sent, so sla_days needs no table or key list.
-- No table, no permission change.
-- Mirror: db/sql/1476_widget_sla_map_kinds.sql (kept identical to prisma/migrations/1476_widget_sla_map_kinds/migration.sql).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  m_old text := '''count'', ''share'', ''avg_days'') THEN';
  m_new text := '''count'', ''share'', ''avg_days'', ''overdue_share'') THEN';
  m_msg_old text := 'count, share or avg_days.';
  m_msg_new text := 'count, share, avg_days or overdue_share.';
  c_old text := '''none'', ''bar'', ''donut'', ''list'') THEN';
  c_new text := '''none'', ''bar'', ''donut'', ''list'', ''map'') THEN';
  c_msg_old text := 'none, bar, donut or list.';
  c_msg_new text := 'none, bar, donut, list or map.';
  marker text := '      i := i + 1;';
  add_blk text := $blk$      IF e ->> 'measure' = 'overdue_share' AND (jsonb_typeof(e -> 'sla_days') IS DISTINCT FROM 'number' OR (e ->> 'sla_days') !~ '^[0-9]+$' OR (e ->> 'sla_days')::int NOT BETWEEN 1 AND 365) THEN
        errs := errs || public.reg_err_item('/items/' || i || '/sla_days', 'invalid', 'A whole number of days from 1 to 365.');
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.admin_save_custom_widgets(jsonb,text,integer)'::regprocedure);
  IF position('overdue_share' IN def) = 0 THEN
    IF position(m_old IN def) = 0 THEN RAISE EXCEPTION 'admin_save_custom_widgets() has no measure list to patch'; END IF;
    IF position(c_old IN def) = 0 THEN RAISE EXCEPTION 'admin_save_custom_widgets() has no chart list with list to patch (apply 1475 first)'; END IF;
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'admin_save_custom_widgets() has no item loop end to patch'; END IF;
    EXECUTE replace(replace(replace(replace(replace(def, m_old, m_new), m_msg_old, m_msg_new), c_old, c_new), c_msg_old, c_msg_new), marker, add_blk || marker);
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_save_custom_widgets(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) TO pmis_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('widget_sla_map_kinds_applied', 'workflow', NULL,
        jsonb_build_object('dashboard.custom_widgets', 'measure overdue_share and chart map added'),
        'The dashboard widget library gets the SLA and map kinds (migration 1476, R2-5 follow-up).');
