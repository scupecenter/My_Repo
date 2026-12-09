-- 6206_data_quality_alert (ML-05): the data quality checks raise an alert by themselves. Additive. No table, no role or permission change.
-- Mirror: db/sql/6206_data_quality_alert.sql (kept identical to prisma/migrations/6206_data_quality_alert/migration.sql).
--
-- Until now the checks of Settings > Data > Quality (0476) were pull-only: nobody learned of a new orphan or an out-of-order date unless they opened the report.
-- data_quality_job_run() is the daily step. It reads the same settings (data_quality_cfg: enabled, which checks, required site fields), counts each enabled check
-- over ALL regions (the job has no caller scope; counts only, never a value of a field) and, for every check with a count above 0, writes ONE in-app notification
-- per System Admin per day (kind alert_rule, link /admin/settings/data/quality?check=<check>, English and Arabic by the user's locale). A repeat run the same day adds
-- nothing. One audit row `data_quality_alert_job` (no actor, via job) holds the counts when anything was raised. The checks themselves are unchanged.
-- It answers only inside the signed job context `data_quality_alert` with no signed-in person (log_ctx_values()); a person, an admin included, another job or a
-- plain request is refused with insufficient_privilege. Owner pmis_definer, REVOKE PUBLIC, EXECUTE to pmis_app only for the two functions below.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION data_quality_job_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.log_ctx_values();
BEGIN
  IF public.app_actor() IS NOT NULL OR coalesce(c ->> 'via', '') <> 'job' OR coalesce(c ->> 'job_name', '') <> 'data_quality_alert' THEN
    RAISE EXCEPTION 'this function is for the data_quality_alert job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- The count of one check over all regions (the rules of data-quality.service.ts, without the caller scope). NULL for a check that is not enabled.
CREATE OR REPLACE FUNCTION data_quality_job_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; out jsonb := '{}'::jsonb; n bigint; flds text[]; cond text;
  allf text[] := ARRAY['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'];
BEGIN
  PERFORM public.data_quality_job_gate();
  cfg := public.data_quality_cfg();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN out; END IF;
  IF cfg -> 'checks' ? 'site_required_empty' THEN
    SELECT coalesce(array_agg(f ORDER BY f), '{}') INTO flds FROM unnest(allf) f WHERE (cfg -> 'required_site_fields') ? f;
    IF cardinality(flds) = 0 THEN n := 0;
    ELSE
      SELECT string_agg(format('(s.%1$I IS NULL OR btrim(s.%1$I::text) = '''')', f), ' OR ') INTO cond FROM unnest(flds) f;
      EXECUTE 'SELECT count(*) FROM public.sites s WHERE s.is_active AND (' || cond || ')' INTO n;
    END IF;
    out := out || jsonb_build_object('site_required_empty', n);
  END IF;
  IF cfg -> 'checks' ? 'dates_out_of_order' THEN
    SELECT count(*) INTO n FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id
     WHERE s.is_active AND ((t.planned_start IS NOT NULL AND t.planned_date IS NOT NULL AND t.planned_start > t.planned_date)
                         OR (t.actual_start IS NOT NULL AND t.actual_date IS NOT NULL AND t.actual_start > t.actual_date));
    out := out || jsonb_build_object('dates_out_of_order', n);
  END IF;
  IF cfg -> 'checks' ? 'site_without_contractor' THEN
    SELECT count(*) INTO n FROM public.sites s
     WHERE s.is_active AND NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = s.id AND t.external_party_id IS NOT NULL);
    out := out || jsonb_build_object('site_without_contractor', n);
  END IF;
  IF cfg -> 'checks' ? 'missing_photos' THEN
    SELECT count(*) INTO n FROM (
      SELECT sl.id, (d.photo_rules ->> 'min_count')::int AS min_count,
             (SELECT count(*)::int FROM public.document_files f WHERE f.slot_id = sl.id AND f.is_current AND f.superseded_by IS NULL AND f.withdrawn_at IS NULL
                AND lower(coalesce(f.mime_type, '')) LIKE 'image/%') AS photos
        FROM public.document_slots sl JOIN public.document_types d ON d.id = sl.doc_type_id JOIN public.sites s ON s.id = sl.site_id
       WHERE s.is_active AND d.is_active AND jsonb_typeof(d.photo_rules::jsonb) = 'object' AND (d.photo_rules ->> 'min_count') ~ '^[1-9][0-9]{0,5}$') x
     WHERE x.photos < x.min_count;
    out := out || jsonb_build_object('missing_photos', n);
  END IF;
  IF cfg -> 'checks' ? 'orphan_ids' THEN
    SELECT count(*) INTO n FROM public.fk_orphan_report() r WHERE r.orphans > 0;
    out := out || jsonb_build_object('orphan_ids', n);
  END IF;
  RETURN out;
END $$;

-- The daily step: counts, then one notification per System Admin and check with a count above 0 (once a day). Returns the notifications written.
CREATE OR REPLACE FUNCTION data_quality_job_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  counts jsonb; k text; v bigint; n integer := 0; w integer; lnk text; ten text; tar text; ben text; bar text; raised jsonb := '{}'::jsonb;
  lbl_en jsonb := '{"site_required_empty": "sites with required fields empty", "dates_out_of_order": "tasks with dates out of order", "site_without_contractor": "sites without a contractor", "orphan_ids": "broken references (orphan IDs)", "missing_photos": "documents with too few photos"}';
  lbl_ar jsonb := '{"site_required_empty": "مواقع حقولها المطلوبة فارغة", "dates_out_of_order": "مهام تواريخها غير مرتبة", "site_without_contractor": "مواقع بلا مقاول", "orphan_ids": "مراجع مكسورة (معرّفات يتيمة)", "missing_photos": "مستندات صورها أقل من المطلوب"}';
BEGIN
  PERFORM public.data_quality_job_gate();
  IF NOT public.job_enabled('data_quality_alert') THEN RETURN 0; END IF;  -- the admin toggle of the scheduler registry (Settings > Schedules)
  counts := public.data_quality_job_counts();
  FOR k, v IN SELECT key, (value #>> '{}')::bigint FROM jsonb_each(counts) ORDER BY key COLLATE "C" LOOP
    CONTINUE WHEN v IS NULL OR v <= 0;
    lnk := '/admin/settings/data/quality?check=' || k;
    ten := 'Data quality: ' || v || ' ' || (lbl_en ->> k);
    tar := 'جودة البيانات: ' || v || ' ' || (lbl_ar ->> k);
    ben := 'The daily data quality check found ' || v || ' ' || (lbl_en ->> k) || '. Open the report to see them.';
    bar := 'وجد الفحص اليومي لجودة البيانات ' || v || ' ' || (lbl_ar ->> k) || '. افتح التقرير لعرضها.';
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    SELECT gm.user_id, 'in_app', 'alert_rule', CASE WHEN ux.locale = 'ar' THEN tar ELSE ten END, CASE WHEN ux.locale = 'ar' THEN bar ELSE ben END, lnk, NULL
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
      JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = gm.user_id AND x.kind = 'alert_rule' AND x.link = lnk
                         AND x.created_at >= date_trunc('day', clock_timestamp()));
    GET DIAGNOSTICS w = ROW_COUNT;
    n := n + w;
    raised := raised || jsonb_build_object(k, v);
  END LOOP;
  IF n > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, after, reason) VALUES ('data_quality_alert_job', 'data_quality', jsonb_build_object('counts', raised, 'notifications', n), 'Automatic data quality alert');
  END IF;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_job_gate()', 'data_quality_job_counts()', 'data_quality_job_run()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_job_counts() TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_job_run() TO pmis_app;
  END IF;
END $$;

-- The toggle: one row of the scheduler registry (1097), so a System Admin switches the daily alert on or off in Settings > Schedules. A missing row means ON.
INSERT INTO job_registry (code, label_en, label_ar, cadence)
VALUES ('data_quality_alert', 'Data quality alert', 'تنبيه جودة البيانات', 'daily')
ON CONFLICT (code) DO NOTHING;
