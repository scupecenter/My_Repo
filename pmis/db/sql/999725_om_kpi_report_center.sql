-- 999725_om_kpi_report_center: O&M KPI pack 6/8 (Uptime / MTTR / MTBF /
-- SLA response + resolution / DLP aging / on-call acknowledgement) as ONE
-- ready report inside the Report Center (report key om_kpi, source om_kpi).
-- No parallel dashboard, no second metrics engine: the Report Center run
-- reads om_kpi_json(region, from, to), the single computation door, exactly
-- like pmo_metrics reads pmo_metric_value.
--   * Sources are the O&M operational records themselves, kept in three
--     door tables fed only through the ingest doors below (the NOC event
--     stream, the ticket stream and the on-call roster of the sibling O&M
--     carriers write here; nothing else writes these tables):
--       om_noc_events   one row per NOC outage/alarm episode
--       om_tickets      one row per O&M ticket (DLP tickets flagged dlp)
--       om_oncall_shifts one row per on-call shift with its acknowledgement
--     Door tables: RLS enabled + forced, pmis_definer policy only, no
--     pmis_app grant, so a direct application read sees nothing (negative
--     RLS is tested); every read goes through om_kpi_json under the
--     caller's region scope.
--   * Approved formulas (period = [from, to + 1 day), downtime clipped to
--     the period, planned work excluded; every ratio/average is NULL when
--     its denominator N = 0, never 0 and never 100):
--       uptime_pct        = (1 - T_unplanned / (T_total - T_approved_maintenance)) * 100
--                           N = unplanned NOC episodes in the period
--       mttr_hours        = sum(restored_at - opened_at - paused) / N in hours
--                           over restored unplanned episodes; N = restored count
--       mtbf_hours        = (T_total - T_approved_maintenance - T_unplanned) / N
--                           (minutes converted to hours); N = unplanned episodes
--       SLA compliance is reported overall and per priority P1-P4
--       (critical=P1, high=P2, medium=P3, low=P4) for response and resolution.
--       sla_response_pct  = 100 * responded_within_target / responded
--       sla_resolution_pct= 100 * resolved_within_target / resolved
--                           targets per severity from Settings om.kpi
--       dlp_avg_age_days  = avg(as_of - opened_at) in days over open DLP
--                           tickets, with aging buckets 0-30 / 31-60 /
--                           61-90 / >90 days (bucket edges from Settings)
--       oncall_ack_pct    = 100 * acknowledged / shifts in the period
--       oncall_coverage_pct = 100 * shift_minutes_clipped / period_min
--   * Every stream carries owning_unit and custody_holder; the report
--     filters on both (NULL filter = all the caller may see) under the
--     membership-region scope and FORCE RLS.
--   * Settings key om.kpi (targets + bucket edges), declared in the
--     settings registry; the report is offered in the Report Center only
--     while om.kpi.enabled is true.
-- Mirror: db/sql/999725_om_kpi_report_center.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Settings: SLA targets per severity and DLP aging bucket edges. Enabled by
-- default (a read-only report); an admin can disable it or retune targets
-- from Settings, no code change.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.kpi',
        '{"enabled":true,"uptime_target_pct":99.9,"response_minutes":{"critical":30,"high":60,"medium":240,"low":480},"resolution_minutes":{"critical":240,"high":480,"medium":1440,"low":4320},"dlp_bucket_days":[30,60,90]}'::jsonb,
        'O&M KPI report (999725, pack 6/8): Uptime/MTTR/MTBF/SLA response+resolution/DLP aging/on-call inside the Report Center. SLA targets are minutes per severity; dlp_bucket_days are the aging bucket edges. Every ratio is NULL when N=0.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.kpi', 'reports', 'object',
   '{"enabled":true,"uptime_target_pct":99.9,"response_minutes":{"critical":30,"high":60,"medium":240,"low":480},"resolution_minutes":{"critical":240,"high":480,"medium":1440,"low":4320},"dlp_bucket_days":[30,60,90]}'::jsonb,
   'admin_save_setting', '/admin/settings/reports',
   'O&M KPI report (999725): SLA response/resolution targets in minutes per severity, uptime target and DLP aging bucket edges for the Report Center om_kpi ready report.',
   'om kpi report center (999725)', now(), ARRAY['global'],
   '{"required_keys":["enabled","uptime_target_pct","response_minutes","resolution_minutes","dlp_bucket_days"]}'::jsonb,
   '{"control":"json","section":"reports/om-kpi","label_en":"O&M KPI targets","label_ar":"أهداف مؤشرات التشغيل والصيانة","order":725}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/reports","en":"Reports settings screen","ar":"شاشة إعدادات التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Source tables. Door tables: RLS on + forced, pmis_definer policy only.
CREATE TABLE IF NOT EXISTS public.om_noc_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text CHECK (site_code IS NULL OR char_length(site_code) <= 60),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
  planned boolean NOT NULL DEFAULT false,
  approved_maintenance boolean NOT NULL DEFAULT false,
  documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0),
  owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120),
  custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120),
  started_at timestamptz(6) NOT NULL,
  restored_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (restored_at IS NULL OR restored_at >= started_at)
);
COMMENT ON TABLE public.om_noc_events IS 'O&M KPI 6/8 (999725): one NOC outage/alarm episode; written only by om_kpi_ingest_noc, read only by om_kpi_json. Only approved maintenance (planned AND approved_maintenance) is excluded from downtime; documented paused minutes are excluded too.';
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS approved_maintenance boolean NOT NULL DEFAULT false;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_noc_events_scope_idx ON public.om_noc_events (region_id, started_at);
CREATE INDEX IF NOT EXISTS om_noc_events_unit_idx ON public.om_noc_events (owning_unit, custody_holder);

CREATE TABLE IF NOT EXISTS public.om_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text CHECK (site_code IS NULL OR char_length(site_code) <= 60),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','paused','resolved','closed','cancelled')),
  dlp boolean NOT NULL DEFAULT false,
  documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0),
  owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120),
  custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120),
  opened_at timestamptz(6) NOT NULL,
  first_response_at timestamptz(6),
  resolved_at timestamptz(6),
  dlp_due_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (first_response_at IS NULL OR first_response_at >= opened_at),
  CHECK (resolved_at IS NULL OR resolved_at >= opened_at)
);
COMMENT ON TABLE public.om_tickets IS 'O&M KPI 6/8 (999725): one O&M ticket; dlp=true marks a defects-liability ticket for DLP aging. Written only by om_kpi_ingest_ticket, read only by om_kpi_json.';
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS priority text CHECK (priority IS NULL OR priority IN ('P1','P2','P3','P4'));
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_tickets_scope_idx ON public.om_tickets (region_id, opened_at);
CREATE INDEX IF NOT EXISTS om_tickets_dlp_idx ON public.om_tickets (dlp, resolved_at) WHERE dlp;
CREATE INDEX IF NOT EXISTS om_tickets_unit_idx ON public.om_tickets (owning_unit, custody_holder);

CREATE TABLE IF NOT EXISTS public.om_oncall_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  user_id uuid,
  owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120),
  custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120),
  starts_at timestamptz(6) NOT NULL,
  ends_at timestamptz(6) NOT NULL,
  acknowledged_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (acknowledged_at IS NULL OR acknowledged_at >= starts_at)
);
COMMENT ON TABLE public.om_oncall_shifts IS 'O&M KPI 6/8 (999725): one on-call shift and its acknowledgement; written only by om_kpi_ingest_oncall, read only by om_kpi_json.';
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_oncall_shifts_scope_idx ON public.om_oncall_shifts (region_id, starts_at);
CREATE INDEX IF NOT EXISTS om_oncall_shifts_unit_idx ON public.om_oncall_shifts (owning_unit, custody_holder);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_noc_events','om_tickets','om_oncall_shifts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
  END LOOP;
END $$;

-- Region scope guard shared by the doors: the session region set
-- (app.region_ids, '*' = all regions) must contain the row/report region.
-- A restricted session naming no region is refused, never widened.
CREATE OR REPLACE FUNCTION public.om_kpi_region_guard(p_region int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om kpi requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v IS NULL OR v = '*' THEN RETURN; END IF;
  IF p_region IS NULL THEN
    RAISE EXCEPTION 'om kpi: pick a region inside your membership scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (p_region::text = ANY (string_to_array(v, ','))) THEN
    RAISE EXCEPTION 'om kpi: region outside your membership scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_kpi_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.kpi';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":true,"uptime_target_pct":99.9,"response_minutes":{"critical":30,"high":60,"medium":240,"low":480},"resolution_minutes":{"critical":240,"high":480,"medium":1440,"low":4320},"dlp_bucket_days":[30,60,90]}'::jsonb;
  END IF;
  RETURN v;
END $$;

-- Ingest doors: the one write path for each source stream, upserted by the
-- source system's own reference so a replayed feed never double-counts.
CREATE OR REPLACE FUNCTION public.om_kpi_ingest_noc(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_noc_events%ROWTYPE;
BEGIN
  PERFORM public.om_kpi_region_guard((p ->> 'region_id')::int);
  INSERT INTO public.om_noc_events (source_ref, region_id, project_id, site_id, site_code, severity, planned,
                                     approved_maintenance, documented_paused_minutes,
                                     owning_unit, custody_holder, started_at, restored_at)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
          nullif(p ->> 'project_id', '')::uuid, nullif(p ->> 'site_id', '')::uuid,
          nullif(p ->> 'site_code', ''),
          coalesce(nullif(p ->> 'severity', ''), 'medium'),
          coalesce((p ->> 'planned')::boolean, false),
          coalesce((p ->> 'approved_maintenance')::boolean, false),
          greatest(coalesce((p ->> 'documented_paused_minutes')::numeric, 0), 0),
          nullif(p ->> 'owning_unit', ''), nullif(p ->> 'custody_holder', ''),
          (p ->> 'started_at')::timestamptz, nullif(p ->> 'restored_at', '')::timestamptz)
  ON CONFLICT (source_ref) DO UPDATE
     SET region_id = EXCLUDED.region_id, project_id = EXCLUDED.project_id,
         site_id = EXCLUDED.site_id, site_code = EXCLUDED.site_code,
         severity = EXCLUDED.severity, planned = EXCLUDED.planned,
         approved_maintenance = EXCLUDED.approved_maintenance,
         documented_paused_minutes = EXCLUDED.documented_paused_minutes,
         owning_unit = EXCLUDED.owning_unit, custody_holder = EXCLUDED.custody_holder,
         started_at = EXCLUDED.started_at, restored_at = EXCLUDED.restored_at,
         updated_at = now()
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'source_ref', r.source_ref);
END $$;

CREATE OR REPLACE FUNCTION public.om_kpi_ingest_ticket(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_tickets%ROWTYPE;
BEGIN
  PERFORM public.om_kpi_region_guard((p ->> 'region_id')::int);
  INSERT INTO public.om_tickets (source_ref, region_id, project_id, site_id, site_code, severity, priority, status, dlp,
                                 documented_paused_minutes, owning_unit, custody_holder,
                                 opened_at, first_response_at, resolved_at, dlp_due_at)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
          nullif(p ->> 'project_id', '')::uuid, nullif(p ->> 'site_id', '')::uuid,
          nullif(p ->> 'site_code', ''),
          coalesce(nullif(p ->> 'severity', ''), 'medium'),
          coalesce(nullif(p ->> 'priority', ''),
                   CASE coalesce(nullif(p ->> 'severity', ''), 'medium')
                     WHEN 'critical' THEN 'P1' WHEN 'high' THEN 'P2'
                     WHEN 'low' THEN 'P4' ELSE 'P3' END),
          coalesce(nullif(p ->> 'status', ''), 'open'),
          coalesce((p ->> 'dlp')::boolean, false),
          greatest(coalesce((p ->> 'documented_paused_minutes')::numeric, 0), 0),
          nullif(p ->> 'owning_unit', ''), nullif(p ->> 'custody_holder', ''),
          (p ->> 'opened_at')::timestamptz, nullif(p ->> 'first_response_at', '')::timestamptz,
          nullif(p ->> 'resolved_at', '')::timestamptz, nullif(p ->> 'dlp_due_at', '')::timestamptz)
  ON CONFLICT (source_ref) DO UPDATE
     SET region_id = EXCLUDED.region_id, project_id = EXCLUDED.project_id,
         site_id = EXCLUDED.site_id, site_code = EXCLUDED.site_code,
         severity = EXCLUDED.severity, priority = EXCLUDED.priority,
         status = EXCLUDED.status, dlp = EXCLUDED.dlp,
         documented_paused_minutes = EXCLUDED.documented_paused_minutes,
         owning_unit = EXCLUDED.owning_unit, custody_holder = EXCLUDED.custody_holder,
         opened_at = EXCLUDED.opened_at, first_response_at = EXCLUDED.first_response_at,
         resolved_at = EXCLUDED.resolved_at, dlp_due_at = EXCLUDED.dlp_due_at,
         updated_at = now()
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'source_ref', r.source_ref);
END $$;

CREATE OR REPLACE FUNCTION public.om_kpi_ingest_oncall(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_oncall_shifts%ROWTYPE;
BEGIN
  PERFORM public.om_kpi_region_guard((p ->> 'region_id')::int);
  INSERT INTO public.om_oncall_shifts (source_ref, region_id, project_id, site_id, user_id, owning_unit, custody_holder,
                                       starts_at, ends_at, acknowledged_at)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
          nullif(p ->> 'project_id', '')::uuid, nullif(p ->> 'site_id', '')::uuid,
          nullif(p ->> 'user_id', '')::uuid,
          nullif(p ->> 'owning_unit', ''), nullif(p ->> 'custody_holder', ''),
          (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz,
          nullif(p ->> 'acknowledged_at', '')::timestamptz)
  ON CONFLICT (source_ref) DO UPDATE
     SET region_id = EXCLUDED.region_id, project_id = EXCLUDED.project_id,
         site_id = EXCLUDED.site_id, user_id = EXCLUDED.user_id,
         owning_unit = EXCLUDED.owning_unit, custody_holder = EXCLUDED.custody_holder,
         starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at,
         acknowledged_at = EXCLUDED.acknowledged_at, updated_at = now()
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'source_ref', r.source_ref);
END $$;

-- The one computation door. Returns {enabled, region_id, from, to, rows:[…]}
-- with one row per indicator: metric, name_en, name_ar, state (the source
-- stream), value (NULL when N = 0), unit, n (the denominator), formula.
CREATE OR REPLACE FUNCTION public.om_kpi_json(p_region int, p_from date, p_to date,
                                              p_owning_unit text DEFAULT NULL,
                                              p_custody_holder text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_kpi_settings();
  d_from date := coalesce(p_from, coalesce(p_to, current_date) - 29);
  d_to date := coalesce(p_to, current_date);
  t_from timestamptz;
  t_to timestamptz;
  period_min numeric;
  resp_t jsonb := coalesce(cfg -> 'response_minutes', '{}'::jsonb);
  reso_t jsonb := coalesce(cfg -> 'resolution_minutes', '{}'::jsonb);
  b1 int := coalesce((cfg -> 'dlp_bucket_days' ->> 0)::int, 30);
  b2 int := coalesce((cfg -> 'dlp_bucket_days' ->> 1)::int, 60);
  b3 int := coalesce((cfg -> 'dlp_bucket_days' ->> 2)::int, 90);
  n_fail int; downtime_min numeric; n_approved int; approved_min numeric;
  n_restored int; mttr_h numeric;
  sla_p jsonb;
  n_resp int; resp_ok int; resp_avg numeric;
  n_reso int; reso_ok int; reso_avg numeric;
  n_dlp int; dlp_avg numeric; dlp_b1 int; dlp_b2 int; dlp_b3 int; dlp_b4 int; dlp_overdue int;
  n_shift int; n_ack int; ack_avg numeric; cover_min numeric;
  rows jsonb;
BEGIN
  PERFORM public.om_kpi_region_guard(p_region);
  IF d_to < d_from THEN
    RAISE EXCEPTION 'om kpi: to is before from' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  t_from := d_from::timestamptz;
  t_to := (d_to + 1)::timestamptz;
  period_min := extract(epoch FROM (t_to - t_from)) / 60;

  -- NOC episodes overlapping the period; downtime clipped to the period,
  -- an unrestored episode counts until the period end.
  SELECT count(*)::int,
         coalesce(sum(greatest(extract(epoch FROM (least(coalesce(restored_at, t_to), t_to)
                                          - greatest(started_at, t_from))) / 60
                               - documented_paused_minutes, 0)), 0),
         count(restored_at)::int,
         CASE WHEN count(restored_at) = 0 THEN NULL
              ELSE avg(greatest(extract(epoch FROM (restored_at - started_at)) / 60
                                - documented_paused_minutes, 0) / 60)
                   FILTER (WHERE restored_at IS NOT NULL) END
    INTO n_fail, downtime_min, n_restored, mttr_h
    FROM public.om_noc_events
   WHERE NOT (planned AND approved_maintenance)
     AND (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
     AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
     AND (p_region IS NULL OR region_id = p_region)
     AND started_at < t_to AND coalesce(restored_at, t_to) > t_from;

  -- Approved maintenance (planned AND approved) clipped to the period:
  -- T_approved_maintenance in the approved uptime/MTBF formulas.
  SELECT count(*)::int,
         coalesce(sum(extract(epoch FROM (least(coalesce(restored_at, t_to), t_to)
                                          - greatest(started_at, t_from))) / 60), 0)
    INTO n_approved, approved_min
    FROM public.om_noc_events
   WHERE planned AND approved_maintenance
     AND (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
     AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
     AND (p_region IS NULL OR region_id = p_region)
     AND started_at < t_to AND coalesce(restored_at, t_to) > t_from;

  -- Tickets opened in the period (cancelled tickets never enter SLA).
  SELECT count(first_response_at)::int,
         count(*) FILTER (WHERE first_response_at IS NOT NULL
           AND greatest(extract(epoch FROM (first_response_at - opened_at)) / 60 - documented_paused_minutes, 0)
               <= coalesce((resp_t ->> severity)::numeric, 240))::int,
         CASE WHEN count(first_response_at) = 0 THEN NULL
              ELSE avg(greatest(extract(epoch FROM (first_response_at - opened_at)) / 60 - documented_paused_minutes, 0))
                   FILTER (WHERE first_response_at IS NOT NULL) END,
         count(resolved_at)::int,
         count(*) FILTER (WHERE resolved_at IS NOT NULL
           AND greatest(extract(epoch FROM (resolved_at - opened_at)) / 60 - documented_paused_minutes, 0)
               <= coalesce((reso_t ->> severity)::numeric, 1440))::int,
         CASE WHEN count(resolved_at) = 0 THEN NULL
              ELSE avg(greatest(extract(epoch FROM (resolved_at - opened_at)) / 60 - documented_paused_minutes, 0))
                   FILTER (WHERE resolved_at IS NOT NULL) END
    INTO n_resp, resp_ok, resp_avg, n_reso, reso_ok, reso_avg
    FROM public.om_tickets
   WHERE status <> 'cancelled'
     AND (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
     AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
     AND (p_region IS NULL OR region_id = p_region)
     AND opened_at >= t_from AND opened_at < t_to;

  -- SLA compliance per priority P1-P4 (response and resolution), NULL at N=0.
  SELECT coalesce(jsonb_object_agg(pr, jsonb_build_object(
           'resp_n', resp_n, 'resp_ok', resp_ok, 'reso_n', reso_n, 'reso_ok', reso_ok)),
         '{}'::jsonb)
    INTO sla_p
    FROM (
      SELECT coalesce(priority, CASE severity WHEN 'critical' THEN 'P1'
                        WHEN 'high' THEN 'P2' WHEN 'low' THEN 'P4' ELSE 'P3' END) AS pr,
             count(first_response_at)::int AS resp_n,
             count(*) FILTER (WHERE first_response_at IS NOT NULL
               AND greatest(extract(epoch FROM (first_response_at - opened_at)) / 60
                            - documented_paused_minutes, 0)
                   <= coalesce((resp_t ->> severity)::numeric, 240))::int AS resp_ok,
             count(resolved_at)::int AS reso_n,
             count(*) FILTER (WHERE resolved_at IS NOT NULL
               AND greatest(extract(epoch FROM (resolved_at - opened_at)) / 60
                            - documented_paused_minutes, 0)
                   <= coalesce((reso_t ->> severity)::numeric, 1440))::int AS reso_ok
        FROM public.om_tickets
       WHERE status <> 'cancelled'
         AND (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
         AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
         AND (p_region IS NULL OR region_id = p_region)
         AND opened_at >= t_from AND opened_at < t_to
       GROUP BY 1) q;

  -- DLP aging as of the period end: open DLP tickets, age in whole days.
  SELECT count(*)::int,
         CASE WHEN count(*) = 0 THEN NULL ELSE avg(greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0)) END,
         count(*) FILTER (WHERE greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) <= b1)::int,
         count(*) FILTER (WHERE greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) > b1 AND greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) <= b2)::int,
         count(*) FILTER (WHERE greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) > b2 AND greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) <= b3)::int,
         count(*) FILTER (WHERE greatest(d_to - opened_at::date - documented_paused_minutes / 1440, 0) > b3)::int,
         count(*) FILTER (WHERE dlp_due_at IS NOT NULL AND dlp_due_at < t_to)::int
    INTO n_dlp, dlp_avg, dlp_b1, dlp_b2, dlp_b3, dlp_b4, dlp_overdue
    FROM public.om_tickets
   WHERE dlp AND resolved_at IS NULL AND status <> 'cancelled'
     AND (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
     AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
     AND (p_region IS NULL OR region_id = p_region)
     AND opened_at < t_to;

  -- On-call shifts overlapping the period; coverage clipped to the period.
  SELECT count(*)::int, count(acknowledged_at)::int,
         CASE WHEN count(acknowledged_at) = 0 THEN NULL
              ELSE avg(extract(epoch FROM (acknowledged_at - starts_at)) / 60)
                   FILTER (WHERE acknowledged_at IS NOT NULL) END,
         coalesce(sum(extract(epoch FROM (least(ends_at, t_to)
                                          - greatest(starts_at, t_from))) / 60), 0)
    INTO n_shift, n_ack, ack_avg, cover_min
    FROM public.om_oncall_shifts
   WHERE (p_owning_unit IS NULL OR owning_unit = p_owning_unit)
     AND (p_custody_holder IS NULL OR custody_holder = p_custody_holder)
     AND (p_region IS NULL OR region_id = p_region)
     AND starts_at < t_to AND ends_at > t_from;

  rows := jsonb_build_array(
    jsonb_build_object('metric','uptime_pct','name_en','Uptime','name_ar','زمن التشغيل','state','noc_events','unit','%',
      'value', CASE WHEN n_fail = 0 OR period_min - approved_min <= 0 THEN NULL
                    ELSE round(((1 - downtime_min / (period_min - approved_min)) * 100)::numeric, 4) END,
      'n', n_fail, 'formula','(1 - T_unplanned / (T_total - T_approved_maintenance)) * 100; NULL when N=0'),
    jsonb_build_object('metric','downtime_minutes','name_en','Unplanned downtime','name_ar','زمن التوقف غير المخطط','state','noc_events','unit','min',
      'value', CASE WHEN n_fail = 0 THEN NULL ELSE round(downtime_min, 2) END,
      'n', n_fail, 'formula','T_unplanned: sum of clipped unplanned episode minutes net of documented paused; NULL when N=0'),
    jsonb_build_object('metric','approved_maintenance_minutes','name_en','Approved maintenance','name_ar','الصيانة المعتمدة','state','noc_events','unit','min',
      'value', CASE WHEN n_approved = 0 THEN NULL ELSE round(approved_min, 2) END,
      'n', n_approved, 'formula','T_approved_maintenance: clipped planned AND approved minutes; NULL when N=0'),
    jsonb_build_object('metric','mttr_hours','name_en','MTTR','name_ar','متوسط زمن الإصلاح','state','noc_events','unit','h',
      'value', CASE WHEN n_restored = 0 THEN NULL ELSE round(mttr_h, 4) END,
      'n', n_restored, 'formula','sum(restored_at - opened_at - paused) / N hours; NULL when N=0'),
    jsonb_build_object('metric','mtbf_hours','name_en','MTBF','name_ar','متوسط الزمن بين الأعطال','state','noc_events','unit','h',
      'value', CASE WHEN n_fail = 0 THEN NULL
                    ELSE round(((period_min - approved_min - downtime_min) / 60 / n_fail)::numeric, 4) END,
      'n', n_fail, 'formula','(T_total - T_approved_maintenance - T_unplanned) / N hours; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct','name_en','SLA response within target','name_ar','الاستجابة ضمن الهدف','state','tickets','unit','%',
      'value', CASE WHEN n_resp = 0 THEN NULL ELSE round((100.0 * resp_ok / n_resp)::numeric, 4) END,
      'n', n_resp, 'formula','100 * responded_within_target / responded; NULL when N=0'),
    jsonb_build_object('metric','sla_response_avg_minutes','name_en','Average first response','name_ar','متوسط زمن الاستجابة الأولى','state','tickets','unit','min',
      'value', CASE WHEN n_resp = 0 THEN NULL ELSE round(resp_avg, 2) END,
      'n', n_resp, 'formula','avg(first_response_at - opened_at) minutes; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct','name_en','SLA resolution within target','name_ar','الحل ضمن الهدف','state','tickets','unit','%',
      'value', CASE WHEN n_reso = 0 THEN NULL ELSE round((100.0 * reso_ok / n_reso)::numeric, 4) END,
      'n', n_reso, 'formula','100 * resolved_within_target / resolved; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_avg_minutes','name_en','Average resolution time','name_ar','متوسط زمن الحل','state','tickets','unit','min',
      'value', CASE WHEN n_reso = 0 THEN NULL ELSE round(reso_avg, 2) END,
      'n', n_reso, 'formula','avg(resolved_at - opened_at) minutes; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct_p1','name_en','SLA response P1','name_ar','استجابة P1','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P1' ->> 'resp_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P1' ->> 'resp_ok')::numeric
                                / (sla_p -> 'P1' ->> 'resp_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P1' ->> 'resp_n')::int, 0),
      'formula','100 * P1 responded within target / P1 responded; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct_p1','name_en','SLA resolution P1','name_ar','حل P1','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P1' ->> 'reso_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P1' ->> 'reso_ok')::numeric
                                / (sla_p -> 'P1' ->> 'reso_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P1' ->> 'reso_n')::int, 0),
      'formula','100 * P1 resolved within target / P1 resolved; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct_p2','name_en','SLA response P2','name_ar','استجابة P2','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P2' ->> 'resp_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P2' ->> 'resp_ok')::numeric
                                / (sla_p -> 'P2' ->> 'resp_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P2' ->> 'resp_n')::int, 0),
      'formula','100 * P2 responded within target / P2 responded; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct_p2','name_en','SLA resolution P2','name_ar','حل P2','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P2' ->> 'reso_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P2' ->> 'reso_ok')::numeric
                                / (sla_p -> 'P2' ->> 'reso_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P2' ->> 'reso_n')::int, 0),
      'formula','100 * P2 resolved within target / P2 resolved; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct_p3','name_en','SLA response P3','name_ar','استجابة P3','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P3' ->> 'resp_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P3' ->> 'resp_ok')::numeric
                                / (sla_p -> 'P3' ->> 'resp_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P3' ->> 'resp_n')::int, 0),
      'formula','100 * P3 responded within target / P3 responded; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct_p3','name_en','SLA resolution P3','name_ar','حل P3','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P3' ->> 'reso_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P3' ->> 'reso_ok')::numeric
                                / (sla_p -> 'P3' ->> 'reso_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P3' ->> 'reso_n')::int, 0),
      'formula','100 * P3 resolved within target / P3 resolved; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct_p4','name_en','SLA response P4','name_ar','استجابة P4','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P4' ->> 'resp_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P4' ->> 'resp_ok')::numeric
                                / (sla_p -> 'P4' ->> 'resp_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P4' ->> 'resp_n')::int, 0),
      'formula','100 * P4 responded within target / P4 responded; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct_p4','name_en','SLA resolution P4','name_ar','حل P4','state','tickets','unit','%',
      'value', CASE WHEN coalesce((sla_p -> 'P4' ->> 'reso_n')::int, 0) = 0 THEN NULL
                    ELSE round((100.0 * (sla_p -> 'P4' ->> 'reso_ok')::numeric
                                / (sla_p -> 'P4' ->> 'reso_n')::numeric)::numeric, 4) END,
      'n', coalesce((sla_p -> 'P4' ->> 'reso_n')::int, 0),
      'formula','100 * P4 resolved within target / P4 resolved; NULL when N=0'),
    jsonb_build_object('metric','dlp_open_count','name_en','Open DLP tickets','name_ar','تذاكر فترة العيوب المفتوحة','state','tickets_dlp','unit','count',
      'value', n_dlp, 'n', n_dlp, 'formula','open DLP tickets as of period end (the count itself)'),
    jsonb_build_object('metric','dlp_avg_age_days','name_en','DLP average age','name_ar','متوسط عمر تذاكر فترة العيوب','state','tickets_dlp','unit','days',
      'value', CASE WHEN n_dlp = 0 THEN NULL ELSE round(dlp_avg, 2) END,
      'n', n_dlp, 'formula','avg(as_of - opened_at) days over open DLP tickets; NULL when N=0'),
    jsonb_build_object('metric','dlp_aging_bucket_1','name_en','DLP aging 0-' || b1 || ' days','name_ar','تقادم فترة العيوب 0-' || b1 || ' يوم','state','tickets_dlp','unit','count',
      'value', dlp_b1, 'n', n_dlp, 'formula','open DLP tickets aged <= ' || b1 || ' days'),
    jsonb_build_object('metric','dlp_aging_bucket_2','name_en','DLP aging ' || (b1 + 1) || '-' || b2 || ' days','name_ar','تقادم فترة العيوب ' || (b1 + 1) || '-' || b2 || ' يوم','state','tickets_dlp','unit','count',
      'value', dlp_b2, 'n', n_dlp, 'formula','open DLP tickets aged ' || (b1 + 1) || '-' || b2 || ' days'),
    jsonb_build_object('metric','dlp_aging_bucket_3','name_en','DLP aging ' || (b2 + 1) || '-' || b3 || ' days','name_ar','تقادم فترة العيوب ' || (b2 + 1) || '-' || b3 || ' يوم','state','tickets_dlp','unit','count',
      'value', dlp_b3, 'n', n_dlp, 'formula','open DLP tickets aged ' || (b2 + 1) || '-' || b3 || ' days'),
    jsonb_build_object('metric','dlp_aging_bucket_4','name_en','DLP aging over ' || b3 || ' days','name_ar','تقادم فترة العيوب أكثر من ' || b3 || ' يوم','state','tickets_dlp','unit','count',
      'value', dlp_b4, 'n', n_dlp, 'formula','open DLP tickets aged over ' || b3 || ' days'),
    jsonb_build_object('metric','dlp_overdue_count','name_en','Overdue DLP tickets','name_ar','تذاكر فترة العيوب المتأخرة','state','tickets_dlp','unit','count',
      'value', dlp_overdue, 'n', n_dlp, 'formula','open DLP tickets past dlp_due_at at period end'),
    jsonb_build_object('metric','oncall_ack_pct','name_en','On-call acknowledgement','name_ar','إقرار المناوبة','state','oncall_shifts','unit','%',
      'value', CASE WHEN n_shift = 0 THEN NULL ELSE round((100.0 * n_ack / n_shift)::numeric, 4) END,
      'n', n_shift, 'formula','100 * acknowledged / shifts; NULL when N=0'),
    jsonb_build_object('metric','oncall_ack_avg_minutes','name_en','Average on-call acknowledgement time','name_ar','متوسط زمن إقرار المناوبة','state','oncall_shifts','unit','min',
      'value', CASE WHEN n_ack = 0 THEN NULL ELSE round(ack_avg, 2) END,
      'n', n_ack, 'formula','avg(acknowledged_at - starts_at) minutes; NULL when N=0'),
    jsonb_build_object('metric','oncall_coverage_pct','name_en','On-call coverage','name_ar','تغطية المناوبة','state','oncall_shifts','unit','%',
      'value', CASE WHEN n_shift = 0 OR period_min <= 0 THEN NULL
                    ELSE round((100 * cover_min / period_min)::numeric, 4) END,
      'n', n_shift, 'formula','100 * clipped shift minutes / period_min; NULL when N=0')
  );

  RETURN jsonb_build_object(
    'enabled', coalesce((cfg ->> 'enabled')::boolean, true),
    'region_id', p_region, 'owning_unit', p_owning_unit,
    'custody_holder', p_custody_holder, 'from', d_from, 'to', d_to, 'rows', rows);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_kpi_region_guard(int)', 'om_kpi_settings()',
    'om_kpi_ingest_noc(jsonb)', 'om_kpi_ingest_ticket(jsonb)',
    'om_kpi_ingest_oncall(jsonb)', 'om_kpi_json(int,date,date,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset: operational KPI source rows are business data; the reset role
-- may clear them like other operational tables (KEEP would leak test data
-- into a reset install), so grant + policy for the reset owners.
DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_noc_events','om_tickets','om_oncall_shifts'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r);
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                         AND tablename = t AND policyname = t || '_reset') THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I USING (true) WITH CHECK (true)', t || '_reset', t, r);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_kpi_report_center_applied', 'setting', 'om.kpi',
        jsonb_build_object('migration', 999725, 'pack', 'om 6/8', 'report_key', 'om_kpi'),
        'Migration 999725: O&M KPI 6/8 Uptime/MTTR/MTBF/SLA/DLP aging/on-call as the om_kpi ready report inside the Report Center; NULL when N=0; no parallel dashboard.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_kpi_report_center_applied');
