-- 2300_hse_incident_module: the HSE incident module, built ON the Incidents & Security register of 0183 (no second register).
-- Mirror: db/sql/2300_hse_incident_module.sql (kept identical to apps/api/prisma/migrations/2300_hse_incident_module/migration.sql).
--
--   Default OFF. The Settings key hse.incidents (enabled = false) switches the new parts on. The Incidents & Security register of 0183 keeps
--   working exactly as before whether the switch is on or off; nothing existing is gated, renamed or removed.
--   1. Settings hse.incidents: enabled, rate_base_hours (the factor of the rate, 200000 by default), recordable_types, recordable_severities,
--      lost_time_types, overdue_notice (days before the due date of a corrective action to warn, and the overdue repeat in days). All editable.
--   2. Lists: IncidentType gains Injury and Observation (the codes of 0183 stay). Severity values are the existing IncidentSeverity list.
--   3. Incidents fields: lost_days (number) and corrective_actions (child list: action, owner, due date, status from ActionStatus, closed date,
--      task link), the same pattern as the action items of a meeting (0057, 0883). A corrective action is a task when the task link is set.
--   4. Table hse_exposure_hours (hours worked per site and month, the base of the rates). Row level security by region, like the incidents; written
--      only through the doors hse_exposure_set / hse_exposure_remove, which need system admin or data entry on the incidents register of the
--      region (no app-role widening).
--   5. hse_incident_rates(from, to, group_by): read only; counts incidents, recordable ones, injured, lost days and hours, and the rate per
--      rate_base_hours, grouped by site, region, month, severity or type. SECURITY INVOKER, so the caller's row level security applies.
--   6b. Settings doors hse_settings_get / hse_settings_set (admin.settings, audited, versioned).
--   6. hse_overdue_tick(): notifies the entry holders of the region about corrective actions due soon or overdue (kind hse_action_due,
--      hse_action_overdue); no-op while the switch is off; one notice per record per day.
--   7. The Settings data reset: hse_exposure_hours rows go with their sites (cascade), covered by the sites part.
--   8. The side-menu key hse_incidents (registers group); it shows only while the switch is on.
-- Additive. SAFE TO REPEAT. No grant is seeded and no permission key is added: the existing module incidents decides who reads and enters.
SELECT set_config('app.region_ids', '*', true);

-- 1. Settings (off by default)
INSERT INTO settings (key, value, description, updated_at)
VALUES ('hse.incidents',
        '{"enabled": false, "rate_base_hours": 200000, "recordable_types": ["Injury", "Safety Incident"], "recordable_severities": ["Moderate", "Major", "Critical"], "lost_time_types": ["Injury", "Safety Incident"], "overdue_notice": {"warn_days": 3, "repeat_days": 1}}'::jsonb,
        'N-125: HSE incident module (off by default): corrective actions as tasks, incident rates, exposure hours, KPI widget and quick report.', now())
ON CONFLICT (key) DO NOTHING;

-- 2. Lists
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('IncidentType', 'Injury',      'Injury',      'إصابة',   5),
  ('IncidentType', 'Observation', 'Observation', 'ملاحظة سلامة', 25)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- 3. Fields of the incidents register
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('incidents', 'lost_days', 'Lost days', 'أيام العمل الضائعة', 'number', false, false, false, NULL, false, 'People and damage', 55, NULL),
  ('incidents', 'corrective_actions', 'Corrective actions', 'الإجراءات التصحيحية', 'child_list', false, false, false,
     '{"max_rows": 100,
       "closing": {"status": "status", "date": "closed_date", "group": "closed"},
       "columns": [
         {"code": "description", "label_en": "Action",      "label_ar": "الإجراء",          "type": "text",      "required": true},
         {"code": "owner",       "label_en": "Owner",       "label_ar": "المسؤول",          "type": "user",      "required": true},
         {"code": "due_date",    "label_en": "Due date",    "label_ar": "تاريخ الاستحقاق",  "type": "date",      "required": true},
         {"code": "status",      "label_en": "Status",      "label_ar": "الحالة",           "type": "list_code", "required": true, "list_catalogue": "ActionStatus"},
         {"code": "closed_date", "label_en": "Closed date", "label_ar": "تاريخ الإغلاق",    "type": "date",      "is_actual": true},
         {"code": "task_id",     "label_en": "Task",        "label_ar": "المهمة",           "type": "task"}]}'::jsonb,
     false, 'Resolution', 85, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- 4. Exposure hours
CREATE TABLE IF NOT EXISTS public.hse_exposure_hours (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id    uuid NOT NULL,
  region_id  integer NOT NULL,
  month      date NOT NULL CHECK (month = date_trunc('month', month)::date),
  hours      numeric(12, 2) NOT NULL CHECK (hours >= 0 AND hours <= 100000000),
  note       text CHECK (note IS NULL OR length(note) <= 500),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hse_exposure_hours_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT hse_exposure_hours_key UNIQUE (site_id, month)
);
CREATE INDEX IF NOT EXISTS hse_exposure_hours_region_month ON public.hse_exposure_hours (region_id, month);
COMMENT ON TABLE public.hse_exposure_hours IS '2300: hours worked per site and month, the base of the HSE incident rates. Written only through hse_exposure_set / hse_exposure_remove.';
ALTER TABLE public.hse_exposure_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hse_exposure_hours FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.hse_exposure_hours;
CREATE POLICY rls_select ON public.hse_exposure_hours FOR SELECT USING (app_region_read(false, region_id));

CREATE OR REPLACE FUNCTION public.hse_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'hse.incidents'), false);
END $$;

CREATE OR REPLACE FUNCTION public.hse_can_enter(p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(actor) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.reg_entry_holders('incidents', p_region) e WHERE e.user_id = actor);
END $$;

CREATE OR REPLACE FUNCTION public.hse_exposure_set(p_site uuid, p_month date, p_hours numeric, p_note text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; m date := date_trunc('month', p_month)::date; rid uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.hse_enabled() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The HSE incident module is switched off in Settings.')); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(s.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.hse_can_enter(s.region_id) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need data entry on Incidents & Security in this region.')); END IF;
  IF p_month IS NULL OR p_hours IS NULL OR p_hours < 0 OR p_hours > 100000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/hours', 'invalid', 'A month and hours from 0 to 100000000.')));
  END IF;
  INSERT INTO public.hse_exposure_hours (site_id, region_id, month, hours, note, updated_by)
  VALUES (s.id, s.region_id, m, p_hours, nullif(btrim(p_note), ''), public.app_actor())
  ON CONFLICT (site_id, month) DO UPDATE SET hours = EXCLUDED.hours, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO rid;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.hse_exposure_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x public.hse_exposure_hours%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO x FROM public.hse_exposure_hours WHERE id = p_id;
  IF NOT FOUND OR NOT public.app_region_check(x.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.hse_can_enter(x.region_id) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need data entry on Incidents & Security in this region.')); END IF;
  DELETE FROM public.hse_exposure_hours WHERE id = p_id;
END $$;

-- 5. The rates (read only, the caller's row level security applies). Only approved, current records count.
CREATE OR REPLACE FUNCTION public.hse_incident_rates(p_from date, p_to date, p_group text DEFAULT 'month')
RETURNS TABLE (group_key text, label text, incidents integer, recordable integer, injured integer, lost_days integer, hours numeric, rate numeric)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; base numeric; rec_t text[]; rec_s text[];
BEGIN
  IF NOT public.hse_enabled() THEN RETURN; END IF;
  IF p_group NOT IN ('site', 'region', 'month', 'severity', 'type') THEN RAISE EXCEPTION 'hse_incident_rates: group_by is site, region, month, severity or type' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'hse_incident_rates: from and to are dates, and to is not before from' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'hse.incidents';
  base := coalesce((cfg ->> 'rate_base_hours')::numeric, 200000);
  SELECT coalesce(array_agg(v), ARRAY[]::text[]) INTO rec_t FROM jsonb_array_elements_text(coalesce(cfg -> 'recordable_types', '[]'::jsonb)) v;
  SELECT coalesce(array_agg(v), ARRAY[]::text[]) INTO rec_s FROM jsonb_array_elements_text(coalesce(cfg -> 'recordable_severities', '[]'::jsonb)) v;
  RETURN QUERY
  WITH inc AS (
    SELECT r.site_id, r.region_id, (r.data ->> 'incident_date')::date AS d, r.data ->> 'severity' AS sev, r.data ->> 'incident_type' AS typ,
           coalesce(nullif(r.data ->> 'injured_count', '')::numeric, 0)::int AS injured, coalesce(nullif(r.data ->> 'lost_days', '')::numeric, 0)::int AS lost,
           ((r.data ->> 'incident_type') = ANY (rec_t) AND (r.data ->> 'severity') = ANY (rec_s)) AS rec
    FROM public.register_records r
    WHERE r.register_key = 'incidents' AND r.is_current AND r.state = 'approved' AND r.data ->> 'incident_date' ~ '^\d{4}-\d{2}-\d{2}'
      AND (r.data ->> 'incident_date')::date BETWEEN p_from AND p_to
  ), k AS (
    SELECT i.*, CASE p_group WHEN 'site' THEN i.site_id::text WHEN 'region' THEN i.region_id::text WHEN 'month' THEN to_char(date_trunc('month', i.d), 'YYYY-MM')
                              WHEN 'severity' THEN coalesce(i.sev, '') ELSE coalesce(i.typ, '') END AS gk FROM inc i
  ), a AS (
    SELECT k.gk, count(*)::int AS n, count(*) FILTER (WHERE k.rec)::int AS rc, sum(k.injured)::int AS inj, sum(k.lost)::int AS ld FROM k GROUP BY k.gk
  ), h AS (
    SELECT CASE p_group WHEN 'site' THEN e.site_id::text WHEN 'region' THEN e.region_id::text WHEN 'month' THEN to_char(e.month, 'YYYY-MM') ELSE '' END AS gk, sum(e.hours) AS hrs
    FROM public.hse_exposure_hours e WHERE e.month BETWEEN date_trunc('month', p_from)::date AND p_to GROUP BY 1
  )
  SELECT a.gk,
         CASE p_group WHEN 'site' THEN coalesce((SELECT s.site_code FROM public.sites s WHERE s.id::text = a.gk), a.gk)
                      WHEN 'region' THEN coalesce((SELECT g.name_en FROM public.regions g WHERE g.id::text = a.gk), a.gk) ELSE a.gk END,
         a.n, a.rc, a.inj, a.ld, coalesce(h.hrs, 0),
         CASE WHEN coalesce(h.hrs, 0) > 0 THEN round(a.rc * base / h.hrs, 2) ELSE NULL END
  FROM a LEFT JOIN h ON h.gk = a.gk
  ORDER BY a.gk;
END $$;

-- 6. Corrective actions due soon or overdue: one notice per record and day, to the entry holders of the region.
CREATE OR REPLACE FUNCTION public.hse_overdue_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; warn int; n int := 0; r record; h record; kind text; ttl text;
BEGIN
  -- the job runs with no session, so the switch is read here and not through hse_enabled(), which needs an actor
  IF NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'hse.incidents'), false) THEN RETURN 0; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'hse.incidents';
  warn := coalesce((cfg -> 'overdue_notice' ->> 'warn_days')::int, 3);
  FOR r IN
    SELECT x.id, x.region_id, min((a ->> 'due_date')::date) AS due
    FROM public.register_records x, jsonb_array_elements(CASE WHEN jsonb_typeof(x.data -> 'corrective_actions') = 'array' THEN x.data -> 'corrective_actions' ELSE '[]'::jsonb END) a
    WHERE x.register_key = 'incidents' AND x.is_current AND x.state = 'approved'
      AND coalesce(a ->> 'closed_date', '') = '' AND coalesce(a ->> 'status', '') NOT IN ('Done', 'Closed', 'Cancelled', 'Completed')
      AND a ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}' AND (a ->> 'due_date')::date <= (p_now::date + warn)
    GROUP BY x.id, x.region_id
  LOOP
    kind := CASE WHEN r.due < p_now::date THEN 'hse_action_overdue' ELSE 'hse_action_due' END;
    ttl := CASE WHEN r.due < p_now::date THEN 'A corrective action is overdue' ELSE 'A corrective action is due soon' END;
    FOR h IN SELECT e.user_id FROM public.reg_entry_holders('incidents', r.region_id) e LIMIT 20 LOOP
      IF NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = h.user_id AND nt.kind = kind AND nt.link LIKE '%' || r.id::text
                     AND nt.created_at >= date_trunc('day', p_now)) THEN
        PERFORM public.reg_notify(h.user_id, kind, ttl, public.reg_label(r.id), r.id);
        n := n + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- 6b. The Settings doors (admin.settings): read and write the hse.incidents key. Validated, audited, versioned (If-Match through p_version).
CREATE OR REPLACE FUNCTION public.hse_settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'hse.incidents';
  RETURN coalesce(v, '{"enabled": false}'::jsonb) || jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0));
END $$;

CREATE OR REPLACE FUNCTION public.hse_settings_set(p_value jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; cur jsonb; nw jsonb; e text; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_value) <> 'object' THEN RAISE EXCEPTION 'the value must be an object' USING ERRCODE = 'check_violation'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_value) LOOP
    IF k NOT IN ('enabled', 'rate_base_hours', 'recordable_types', 'recordable_severities', 'lost_time_types', 'overdue_notice') THEN RAISE EXCEPTION 'unknown key %', k USING ERRCODE = 'check_violation'; END IF;
  END LOOP;
  IF p_value ? 'enabled' AND jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN RAISE EXCEPTION 'enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
  IF p_value ? 'rate_base_hours' AND (jsonb_typeof(p_value -> 'rate_base_hours') <> 'number' OR (p_value ->> 'rate_base_hours')::numeric NOT BETWEEN 1 AND 100000000) THEN RAISE EXCEPTION 'rate_base_hours is 1 to 100000000' USING ERRCODE = 'check_violation'; END IF;
  FOREACH k IN ARRAY ARRAY['recordable_types', 'recordable_severities', 'lost_time_types'] LOOP
    IF p_value ? k THEN
      IF jsonb_typeof(p_value -> k) <> 'array' OR jsonb_array_length(p_value -> k) > 40 THEN RAISE EXCEPTION '% is a list of at most 40 codes', k USING ERRCODE = 'check_violation'; END IF;
      FOR e IN SELECT jsonb_array_elements_text(p_value -> k) LOOP
        IF NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.code = e AND v.catalogue_code = CASE WHEN k = 'recordable_severities' THEN 'IncidentSeverity' ELSE 'IncidentType' END) THEN
          RAISE EXCEPTION 'unknown code % in %', e, k USING ERRCODE = 'check_violation';
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF p_value ? 'overdue_notice' AND (jsonb_typeof(p_value -> 'overdue_notice') <> 'object'
     OR coalesce((p_value -> 'overdue_notice' ->> 'warn_days')::int, 3) NOT BETWEEN 0 AND 60
     OR coalesce((p_value -> 'overdue_notice' ->> 'repeat_days')::int, 1) NOT BETWEEN 1 AND 60) THEN RAISE EXCEPTION 'overdue_notice: warn_days 0 to 60, repeat_days 1 to 60' USING ERRCODE = 'check_violation'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'hse.incidents' FOR UPDATE;
  bef := public.hse_settings_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'hse.incidents';
  nw := coalesce(cur, '{}'::jsonb) || p_value || jsonb_build_object('version', (bef ->> 'version')::integer + 1);
  UPDATE public.settings SET value = nw, updated_at = now() WHERE key = 'hse.incidents';
  PERFORM public.log_audit_write('hse_incidents_settings_update', 'setting', 'hse.incidents', bef, public.hse_settings_get(), p_reason);
  RETURN public.hse_settings_get();
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hse_exposure_hours TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['hse_enabled()', 'hse_can_enter(integer)', 'hse_exposure_set(uuid,date,numeric,text)', 'hse_exposure_remove(uuid)', 'hse_incident_rates(date,date,text)', 'hse_overdue_tick(timestamptz)', 'hse_settings_get()', 'hse_settings_set(jsonb,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.hse_enabled(), public.hse_can_enter(integer), public.hse_exposure_set(uuid, date, numeric, text), public.hse_exposure_remove(uuid), public.hse_incident_rates(date, date, text), public.hse_settings_get(), public.hse_settings_set(jsonb, integer, text) TO pmis_app;
  END IF;
END $$;

-- 7b. The side-menu catalogue key (labels, icon, route stay in the web code). The entry shows only while the switch is on (me.nav).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('hse_incidents', 'registers', 29, '2300')
ON CONFLICT (key) DO NOTHING;

-- 7. The Settings data reset (0152): hse_exposure_hours rows go with their sites (ON DELETE CASCADE on the site key), so they belong to the sites part.
-- data_reset_plan() and data_reset_core() stop on a table without a decision or a place: patch the stored text idempotently (0887 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''hse_exposure_hours''' IN def) = 0 THEN
    IF position('(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_checklist_items row was not found'; END IF;
    def := replace(def, '(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''hse_exposure_hours'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''hse_exposure_hours''' IN def) = 0 THEN
    IF position('''task_checklist_items'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''task_checklist_items'', ', '''task_checklist_items'', ''hse_exposure_hours'', ');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, DELETE ON public.hse_exposure_hours TO pmis_reset_owner;
