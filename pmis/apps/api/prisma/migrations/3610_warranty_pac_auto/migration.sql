-- 3610_warranty_pac_auto: the warranty counter of a site starts by itself on the PAC date (G-13). Named follow-up of GR-4 (1136): "auto-create the site counter when PAC is approved".
-- Mirror: db/sql/3610_warranty_pac_auto.sql (kept identical to apps/api/prisma/migrations/3610_warranty_pac_auto/migration.sql).
--
-- WHAT. Setting warranty.pac_auto {enabled (false), lead_days (30), tasks: {<WarrantyKind code>: {pac: <task code>, fac: <task code or null>}}}. The default map is SiteDlp = B13 (CW PAC) and
-- B15 (CW FAC), Equipment = D16 (TE PAC) and D18 (TE FAC), the same tasks the dashboard already reads. OFF by default: nothing is derived while it is off.
-- With it on, warranty_pac_counters() gives, per site and per kind whose PAC task is approved: the PAC date, the months (the Warranty / DLP record when there is one, else the Settings
-- table of default months, 1366), start = PAC date, end = start + months, status (active, expiring, expired, closed by FAC, or no_months) and the source:
--   * pac    derived from the PAC task, nothing was typed;
--   * record a Warranty / DLP record (kind, no serial) of the site exists: ITS start, months and end win (manual override kept), `differs` says when its start is not the PAC date.
-- Nothing is written to a register and no approval is bypassed: the counter is a derived reader, so it cannot drift from the task or from the record. The dashboard alerts strip counts the
-- derived counters (source pac) that expired or end soon; the records are already covered by the expiry radar.
-- No table, no permission key, no role. EXECUTE to pmis_app on the reader and the writer (admin_save_* convention). The writer is System Admin (admin.settings edit), reason, If-Match, audited.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warranty.pac_auto', '{"enabled": false, "lead_days": 30, "tasks": {"SiteDlp": {"pac": "B13", "fac": "B15"}, "Equipment": {"pac": "D16", "fac": "D18"}}}'::jsonb,
        'G-13: the warranty counter of a site starts on its PAC date (off by default). Changed only through admin_save_warranty_pac_auto.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION warranty_pac_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'warranty_pac_cfg: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warranty.pac_auto'), false),
    'lead_days', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'lead_days') = 'number' AND (s.value ->> 'lead_days') ~ '^[0-9]{1,3}$' THEN (s.value ->> 'lead_days')::int END FROM public.settings s WHERE s.key = 'warranty.pac_auto'), 30),
    'tasks', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'tasks') = 'object' THEN s.value -> 'tasks' END FROM public.settings s WHERE s.key = 'warranty.pac_auto'),
                      '{"SiteDlp": {"pac": "B13", "fac": "B15"}, "Equipment": {"pac": "D16", "fac": "D18"}}'::jsonb))
  );
END $$;

CREATE OR REPLACE FUNCTION warranty_pac_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warranty.pac_auto';
  RETURN public.warranty_pac_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warranty.pac_auto'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, lead_days 0..999, tasks: {kind: {pac, fac|null}} (1 to 10 kinds)}. A kind is a code of the list WarrantyKind, a task code is one of the task definitions.
CREATE OR REPLACE FUNCTION admin_save_warranty_pac_auto(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; e jsonb; tasks jsonb := '{}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'lead_days', 'tasks') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.')); END IF;
  IF jsonb_typeof(p_body -> 'lead_days') IS DISTINCT FROM 'number' OR (p_body ->> 'lead_days') !~ '^[0-9]{1,3}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'lead_days is a whole number from 0 to 999.')); END IF;
  IF jsonb_typeof(p_body -> 'tasks') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_body -> 'tasks')) NOT BETWEEN 1 AND 10 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tasks lists 1 to 10 warranty kinds.'));
  END IF;
  FOR k, e IN SELECT * FROM jsonb_each(p_body -> 'tasks') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = 'WarrantyKind' AND v.code = k AND v.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Not a warranty kind: ' || left(k, 40)));
    END IF;
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) kk WHERE kk NOT IN ('pac', 'fac')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each kind has a pac task and an optional fac task.'));
    END IF;
    IF jsonb_typeof(e -> 'pac') IS DISTINCT FROM 'string' OR NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = e ->> 'pac') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The PAC task of ' || left(k, 40) || ' is not a task code.'));
    END IF;
    IF coalesce(jsonb_typeof(e -> 'fac'), 'null') NOT IN ('null', 'string') OR (jsonb_typeof(e -> 'fac') = 'string' AND NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = e ->> 'fac')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The FAC task of ' || left(k, 40) || ' is not a task code.'));
    END IF;
    tasks := tasks || jsonb_build_object(k, jsonb_build_object('pac', e ->> 'pac', 'fac', nullif(e ->> 'fac', '')));
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warranty.pac_auto', '{"enabled": false, "lead_days": 30, "tasks": {"SiteDlp": {"pac": "B13", "fac": "B15"}, "Equipment": {"pac": "D16", "fac": "D18"}}}'::jsonb, 'G-13 warranty start on PAC.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warranty.pac_auto' FOR UPDATE;
  cur := public.warranty_pac_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warranty.pac_auto') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'lead_days', (p_body ->> 'lead_days')::int, 'tasks', tasks);
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warranty.pac_auto';
  PERFORM public.log_audit_write('warranty_pac_auto_update', 'setting', 'warranty.pac_auto', cur, nxt, btrim(p_reason));
  RETURN public.warranty_pac_state();
END $$;

-- The counters (invoker rights: the region rules on sites and records apply). p_site NULL = all visible sites (at most p_limit rows, soonest end first).
CREATE OR REPLACE FUNCTION warranty_pac_counters(p_site uuid DEFAULT NULL, p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.warranty_pac_cfg(); lead int := (cfg ->> 'lead_days')::int; today date := public.cal_today(); items jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN p_limit := 500; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled', false, 'lead_days', lead, 'items', items);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('site_id', z.site_id, 'site_code', z.site_code, 'kind', z.kind, 'pac_task', z.pac_code, 'pac_date', z.pac_date, 'fac_date', z.fac_date,
           'source', z.source, 'record_entity_id', z.rec_entity, 'months', z.months, 'start_date', z.start_date, 'end_date', z.end_date, 'differs', z.differs, 'status', z.status,
           'days_left', CASE WHEN z.end_date IS NOT NULL THEN z.end_date - today END)) ORDER BY z.end_date NULLS LAST, z.site_code, z.kind), '[]'::jsonb)
    INTO items
  FROM (
    SELECT y.*, CASE WHEN y.fac_date IS NOT NULL THEN 'closed' WHEN y.end_date IS NULL THEN 'no_months' WHEN y.end_date < today THEN 'expired' WHEN y.end_date <= today + lead THEN 'expiring' ELSE 'active' END AS status
    FROM (
      SELECT x.site_id, x.site_code, x.kind, x.pac_code, x.pac_date, x.fac_date, x.rec_entity,
             CASE WHEN x.rec_entity IS NOT NULL THEN 'record' ELSE 'pac' END AS source,
             x.months, x.start_date,
             CASE WHEN x.rec_end IS NOT NULL THEN x.rec_end WHEN x.months IS NOT NULL THEN (x.start_date + (x.months::text || ' months')::interval)::date END AS end_date,
             (x.rec_entity IS NOT NULL AND x.pac_date IS NOT NULL AND x.start_date IS DISTINCT FROM x.pac_date) AS differs
      FROM (
        SELECT w.site_id, w.site_code, w.kind, w.pac_code, w.pac_date, w.fac_date, rc.entity_id AS rec_entity,
               CASE WHEN rc.entity_id IS NOT NULL AND (rc.data ->> 'months') ~ '^[0-9]{1,3}$' THEN (rc.data ->> 'months')::int
                    ELSE nullif(public.warranty_default_months_for(w.site_id, rc.data ->> 'contractor_record_id') ->> 'months', '')::int END AS months,
               CASE WHEN rc.entity_id IS NOT NULL AND (rc.data ->> 'start_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN (rc.data ->> 'start_date')::date ELSE w.pac_date END AS start_date,
               CASE WHEN rc.entity_id IS NOT NULL AND (rc.data ->> 'end_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN (rc.data ->> 'end_date')::date END AS rec_end
        FROM (
          SELECT s.id AS site_id, s.site_code, k.key AS kind, k.value ->> 'pac' AS pac_code,
                 (SELECT max(coalesce(t.actual_date, t.approved_date)) FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
                   WHERE t.site_id = s.id AND td.workflow_id = s.workflow_version_id AND td.code = k.value ->> 'pac' AND t.state = 'approved') AS pac_date,
                 (SELECT max(coalesce(t.actual_date, t.approved_date)) FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
                   WHERE t.site_id = s.id AND td.workflow_id = s.workflow_version_id AND td.code = nullif(k.value ->> 'fac', '') AND t.state = 'approved') AS fac_date
          FROM public.sites s CROSS JOIN LATERAL jsonb_each(cfg -> 'tasks') k
          WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled' AND (p_site IS NULL OR s.id = p_site)
        ) w
        LEFT JOIN LATERAL (SELECT r.* FROM public.register_records r
                            WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state = 'approved' AND r.site_id = w.site_id AND r.data ->> 'warranty_kind' = w.kind
                              AND coalesce(r.data ->> 'serial_no', '') = '' ORDER BY r.created_at DESC LIMIT 1) rc ON true
        WHERE w.pac_date IS NOT NULL OR rc.entity_id IS NOT NULL
      ) x
    ) y
    ORDER BY CASE WHEN y.fac_date IS NOT NULL THEN 1 ELSE 0 END, y.site_code, y.kind LIMIT p_limit
  ) z;
  RETURN jsonb_build_object('enabled', true, 'lead_days', lead, 'items', items);
END $$;

-- Alerts strip: the derived counters (no record of the site and kind) that expired or end within lead_days. The records are counted by the expiry radar already.
CREATE OR REPLACE FUNCTION warranty_pac_strip() RETURNS TABLE (expired integer, soon integer, lead_days integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  WITH c AS (SELECT public.warranty_pac_counters(NULL, 1000) AS j)
  SELECT (count(*) FILTER (WHERE i ->> 'status' = 'expired'))::int, (count(*) FILTER (WHERE i ->> 'status' = 'expiring'))::int, (SELECT (c.j ->> 'lead_days')::int FROM c)
  FROM c, jsonb_array_elements(c.j -> 'items') i WHERE i ->> 'source' = 'pac'
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warranty_pac_cfg()', 'warranty_pac_state()', 'admin_save_warranty_pac_auto(jsonb, text, integer)', 'warranty_pac_counters(uuid, integer)', 'warranty_pac_strip()'] LOOP
    IF f IN ('warranty_pac_cfg()', 'warranty_pac_state()', 'admin_save_warranty_pac_auto(jsonb, text, integer)') THEN EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION warranty_pac_cfg(), warranty_pac_state(), admin_save_warranty_pac_auto(jsonb, text, integer), warranty_pac_counters(uuid, integer), warranty_pac_strip() TO pmis_app;
  END IF;
END $$;
