-- 9354_ml05_dq_daily_alert (ML-05): the Data quality report is now read by something. The engine, settings and page are built
-- (0476, data-quality.service.ts, DataQuality.tsx), but no job, alert rule or notification ever read it. The daily job now runs the enabled
-- checks and sends one in-app alert per check with a count and a link to the report.
-- Mirror: db/sql/9354_ml05_dq_daily_alert.sql (kept identical to prisma/migrations/9354_ml05_dq_daily_alert/migration.sql).
--
-- data_quality_daily_check(): reads data_quality_cfg() (the lenient reader, no actor needed — data_quality_state() requires a signed-in actor
-- and data_quality_orphans() requires an admin, so neither is callable from a job). Each enabled check is counted with the same SQL the report
-- uses (data-quality.service.ts run()), system-wide — the daily alert covers all regions, while the page stays region-scoped. Findings are NOT
-- security events, so they go to the System Admins as in-app notifications (notif_admin_users(), 0530), not through sec_alert_raise (0240,
-- which is the pattern of the backup_missing security alert). One alert per check per day: the title carries the check, the count and the date,
-- and the insert dedupes on kind + title like expiry_radar_notify. The link is the report page (/admin/settings/data/quality). Returns the
-- number of notifications written. No table, no setting, no permission change.

CREATE OR REPLACE FUNCTION data_quality_daily_check() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.data_quality_cfg();
  today text := to_char((now() AT TIME ZONE 'Africa/Tripoli')::date, 'YYYY-MM-DD');
  chk text; n bigint := 0; cnt bigint; v_title text; v_body text; u record; rows_n integer;
  flds text[] := ARRAY['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'];
  req text[]; f text; cond text;
BEGIN
  -- In-DB proof: only the signed job context named data_quality_alert (app_begin HMAC) may run this; any other caller is refused.
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'data_quality_alert' THEN
    RAISE EXCEPTION 'data_quality_daily_check: job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  FOR chk IN SELECT value FROM jsonb_array_elements_text(cfg -> 'checks') LOOP
    cnt := NULL;
    IF chk = 'site_required_empty' THEN
      -- the required fields, validated against the same closed list the settings writer enforces (0476); never user input in the SQL
      SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO req FROM (SELECT value AS x FROM jsonb_array_elements_text(cfg -> 'required_site_fields')) s WHERE s.x = ANY (flds);
      IF coalesce(array_length(req, 1), 0) > 0 THEN
        cond := (SELECT string_agg(format('s.%I IS NULL OR btrim(s.%I::text) = ''''', fld, fld), ' OR ') FROM unnest(req) AS fld);
        EXECUTE format('SELECT count(*) FROM public.sites s WHERE s.is_active AND (%s)', cond) INTO cnt;
      ELSE cnt := 0; END IF;
    ELSIF chk = 'dates_out_of_order' THEN
      SELECT count(*) INTO cnt FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id
       WHERE s.is_active AND ((t.planned_start IS NOT NULL AND t.planned_date IS NOT NULL AND t.planned_start > t.planned_date)
                           OR (t.actual_start IS NOT NULL AND t.actual_date IS NOT NULL AND t.actual_start > t.actual_date));
    ELSIF chk = 'site_without_contractor' THEN
      SELECT count(*) INTO cnt FROM public.sites s WHERE s.is_active
       AND NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = s.id AND t.external_party_id IS NOT NULL);
    ELSIF chk = 'orphan_ids' THEN
      SELECT coalesce(sum(r.orphans), 0) INTO cnt FROM public.fk_orphan_report() r;
    ELSIF chk = 'missing_photos' THEN
      SELECT count(*) INTO cnt FROM (
        SELECT (d.photo_rules ->> 'min_count')::int AS min_count,
               (SELECT count(*)::int FROM public.document_files f WHERE f.slot_id = sl.id AND f.is_current AND f.superseded_by IS NULL AND f.withdrawn_at IS NULL
                  AND lower(coalesce(f.mime_type, '')) LIKE 'image/%') AS photos
          FROM public.document_slots sl JOIN public.document_types d ON d.id = sl.doc_type_id JOIN public.sites s ON s.id = sl.site_id
         WHERE s.is_active AND d.is_active AND jsonb_typeof(d.photo_rules::jsonb) = 'object' AND (d.photo_rules ->> 'min_count') ~ '^[1-9][0-9]{0,5}$') x
       WHERE x.photos < x.min_count;
    END IF;
    IF cnt IS NULL OR cnt = 0 THEN CONTINUE; END IF;
    v_title := 'Data quality: ' || chk || ' — ' || cnt::text || ' findings (' || today || ')';
    v_body := 'The data quality report found ' || cnt::text || ' ' || chk || ' findings today. Open the report to see them.';
    FOR u IN SELECT user_id FROM public.notif_admin_users() LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      SELECT u.user_id, 'in_app', 'data_quality', v_title, v_body, '/admin/settings/data/quality', 'data_quality'
      WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'data_quality' AND nt.title = v_title);
      GET DIAGNOSTICS rows_n = ROW_COUNT;
      n := n + rows_n;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

GRANT SELECT ON sites, task_instances, document_slots, document_types, document_files TO pmis_definer;
GRANT SELECT, INSERT ON notifications TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION data_quality_daily_check() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION data_quality_daily_check() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION data_quality_daily_check() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_daily_check() TO pmis_app;
  END IF;
END $$;
