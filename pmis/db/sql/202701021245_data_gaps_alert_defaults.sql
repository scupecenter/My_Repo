-- 202701021245_data_gaps_alert_defaults: two additions to the automation centre (contract 0.15.202701021245). Notifications only, additive.
-- Mirror: db/sql/202701021245_data_gaps_alert_defaults.sql (kept identical to prisma/migrations/202701021245_data_gaps_alert_defaults/migration.sql).
--
--   data_gaps  {min_sites >= 1, optional default 1, no upper cap}  weekly data-completeness reminder: fires once a week for every region that has at least `min_sites`
--              active sites with a data gap (a delivery scenario that is not set, or a task with no actual date that a later task of the site already has).
--              period: the working week (Sunday), target: the region id. Placeholders {{region}}, {{count}} (the sites with a gap), {{week}}. The audience is
--              the module audience of 0342 (the people who work on the module in that region), so the reminder reaches the data owners of the region.
--              Link default /sites?data_gaps=with.
--   alert_rules_seed_defaults()  puts the default rules in place once: one record_idle rule for each main register that exists and is enabled (a record
--              in the entry state for 14 days), audience = the register's module, and one data_gaps rule for the sites. A default is a normal alert
--              rule: an admin switches it off or edits it in the Automation centre and the change is kept (a rule that exists is never touched). It runs at the
--              start of alert_rules_run(), authored by the internal System actor (system_user_id()), so it needs no human admin.
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects: each is patched in place and idempotently (the stored
-- text is extended at anchors), so kinds added by other migrations stay. Sections 1-7 add no table; section 8 adds the complete engine tables with
-- their data-reset classification and narrow definer rights (see the end of the file).

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('data_gaps' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''data_gaps'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('data_gaps' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'data_gaps' THEN
    IF p_params - 'min_sites' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only min_sites.');
    END IF;
    IF p_params ? 'min_sites' AND (coalesce(p_params ->> 'min_sites', '') !~ '^[0-9]+$' OR (p_params ->> 'min_sites')::numeric < 1) THEN
      errs := errs || jsonb_build_object('path', '/params/min_sites', 'code', 'invalid', 'message', 'min_sites is at least 1, with no upper cap.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 3. the default rules, created once and never touched again
CREATE OR REPLACE FUNCTION public.alert_rules_seed_defaults() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE author uuid; d record; n integer := 0; c text;
BEGIN
  author := public.system_user_id();
  IF author IS NULL THEN RETURN 0; END IF;
  FOR d IN SELECT rd.register_key, rd.name_en, rd.name_ar, rd.module_key FROM public.register_definitions rd
            WHERE rd.is_active AND rd.enabled AND rd.register_key IN ('acquisition', 'procurement', 'change_control', 'issues', 'risks', 'rf_design', 'permits', 'gecol', 'hlc')
            ORDER BY rd.sort_order, rd.register_key LOOP
    c := 'idle-' || replace(d.register_key, '_', '-');
    IF NOT EXISTS (SELECT 1 FROM public.alert_rules WHERE code = c) THEN
      INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by)
      VALUES (c, 'record_idle', jsonb_build_object('register_key', d.register_key, 'state', 'entry', 'days', 14), jsonb_build_object('type', 'module', 'module', d.module_key),
              d.name_en || ' record idle for {{days}} days: {{record}}', coalesce(d.name_ar, d.name_en) || ': سجل بلا حركة منذ {{days}} أيام: {{record}}',
              '{{record}} has been {{state}} for at least {{days}} days.', '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.', NULL, true, author, author);
      n := n + 1;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.alert_rules WHERE code = 'data-completeness-weekly') THEN
    INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by)
    VALUES ('data-completeness-weekly', 'data_gaps', '{}'::jsonb, '{"type":"module","module":"sites"}'::jsonb,
            'Data to complete: {{region}}', 'بيانات تحتاج استكمالاً: {{region}}',
            '{{count}} site(s) in {{region}} have missing data for the week of {{week}}. Open the sites with data gaps and complete them.',
            '{{count}} موقعاً في {{region}} ينقصها بيانات لأسبوع {{week}}. افتح المواقع ذات النواقص واستكملها.', '/sites?data_gaps=with', true, author, author);
    n := n + 1;
  END IF;
  RETURN n;
END $$;

-- 4. the daily evaluation: seed the defaults first, then the data_gaps kind
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('alert_rules_seed_defaults' IN def) = 0 THEN
    IF regexp_replace(def, '(BEGIN\s+)(FOR r IN SELECT \* FROM public\.alert_rules x WHERE x\.enabled)', 'X\2') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the rule loop anchor was not found';
    END IF;
    def := regexp_replace(def, '(BEGIN\s+)(FOR r IN SELECT \* FROM public\.alert_rules x WHERE x\.enabled)', '\1PERFORM public.alert_rules_seed_defaults();' || chr(10) || '  \2');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('''data_gaps''' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'data_gaps' THEN
      FOR c IN SELECT rg.id AS rid, rg.name_en AS rn_en, coalesce(rg.name_ar, rg.name_en) AS rn_ar, g.cnt
               FROM public.regions rg
               JOIN LATERAL (SELECT count(*) AS cnt FROM public.sites s
                              WHERE s.region_id = rg.id AND s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
                                AND (s.delivery_scenario IS NULL
                                     OR EXISTS (SELECT 1 FROM public.task_instances ti
                                                  JOIN public.task_definitions td ON td.id = ti.task_def_id AND NOT td.is_milestone_task
                                                  JOIN public.task_predecessors tp ON tp.predecessor_id = ti.task_def_id
                                                  JOIN public.task_instances si ON si.site_id = s.id AND si.task_def_id = tp.task_def_id AND si.actual_date IS NOT NULL
                                                 WHERE ti.site_id = s.id AND ti.actual_date IS NULL AND NOT ti.is_na AND ti.state NOT IN ('approved', 'na', 'skipped')))) g ON true
               WHERE g.cnt >= coalesce(nullif(r.params ->> 'min_sites', '')::numeric, 1)
               ORDER BY rg.id LOOP
        t_en := replace(replace(replace(r.title_en, '{{region}}', c.rn_en), '{{count}}', c.cnt::text), '{{week}}', wk::text);
        t_ar := replace(replace(replace(r.title_ar, '{{region}}', c.rn_ar), '{{count}}', c.cnt::text), '{{week}}', wk::text);
        b_en := replace(replace(replace(r.body_en, '{{region}}', c.rn_en), '{{count}}', c.cnt::text), '{{week}}', wk::text);
        b_ar := replace(replace(replace(r.body_ar, '{{region}}', c.rn_ar), '{{count}}', c.cnt::text), '{{week}}', wk::text);
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.rid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/sites?data_gaps=with'), 'sites');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;

-- Rights: no table grant is added here (least privilege). alert_rules_seed_defaults() and the data_gaps branch run as sham_definer, which already holds the
-- reads they use and owns alert_rules, so no widening is needed. The seed function is a door: EXECUTE only for sham_definer (called by alert_rules_run),
-- revoked from PUBLIC and both app aliases below. alert_rules keeps ENABLE + FORCE ROW LEVEL SECURITY (asserted below, no policy is widened).
-- Reads are set-based per region in id order (paginated by region); there is no cap on users, sites or regions.
DO $$
BEGIN
  ALTER FUNCTION public.alert_rules_seed_defaults() OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.alert_rules_seed_defaults() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.alert_rules_seed_defaults() TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON FUNCTION public.alert_rules_seed_defaults() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.alert_rules_seed_defaults() FROM pmis_app;
  END IF;
  ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.alert_rules FORCE ROW LEVEL SECURITY;
END $$;

-- 6. AI read scope for data gaps: ai.view (explicit) + ai_read.data_gaps view
-- (no role by default; an admin grants it in the permission grid) gate every
-- AI read of site data gaps, on top of row security. The AI capability
-- data_gaps.review is proposal-only with can_execute=false hard and HITL:
-- it never executes, writes, sends or changes a rule. Scope caps are per
-- proposal only; there is no cap on users, sites or regions.
CREATE OR REPLACE FUNCTION public.ai_read_scopes() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(s.scope ORDER BY s.scope), '[]'::jsonb)
  FROM unnest(ARRAY['companies', 'dashboards', 'data_gaps', 'documents', 'registers', 'reports', 'sites', 'tasks', 'warehouse']) AS s(scope)
  WHERE (public.ai_cfg() ->> 'access') <> 'off'
    AND public.app_has_permission(public.app_actor(), 'ai', 'view')
    AND (public.app_has_permission(public.app_actor(), 'ai_read.' || s.scope, 'view')
         OR public.app_has_permission(public.app_actor(), 'ai_read', 'view'));
$$;
REVOKE ALL ON FUNCTION public.ai_read_scopes() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.ai_read_scopes() TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_read_scopes() TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_read_scopes() TO pmis_app;
  END IF;
END $$;

-- 7. data_gaps.review joins the proposal-only hard list at the DB layer too:
-- suggest_only ceiling, citations required, confirm/auto/execute refused,
-- can_execute=false hard, HITL mandatory. The deterministic data_gaps engine
-- above never depends on this layer: with AI off, alert_rules_run is unchanged.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
VALUES
  ('ai.actions.modes.data_gaps.review', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Data gaps review: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required, ai.view + ai_read.data_gaps scope gate every read.', '202701021245 data_gaps alert defaults', now())
ON CONFLICT (key) DO NOTHING;
DO $$
DECLARE f record; def text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prokind = 'f'
              AND pg_get_functiondef(p.oid) LIKE '%change_control.governance_memo%'
              AND pg_get_functiondef(p.oid) NOT LIKE '%data_gaps.review%' LOOP
    def := pg_get_functiondef(f.oid);
    def := replace(def, '''change_control.governance_memo'')', '''change_control.governance_memo'', ''data_gaps.review'')');
    def := replace(def, '''change_control.governance_memo'',', '''change_control.governance_memo'', ''data_gaps.review'',');
    EXECUTE def;
  END LOOP;
END $$;

-- =====================================================================
-- 8. The complete data_gaps engine (Gemini ruling: complete, not a phase).
--    The weekly alert kind above stays as the reminder surface; this section
--    adds the deterministic engine behind it: rules, findings with a full
--    lifecycle, asynchronous scans on the one automation_event_outbox,
--    scheduled + event scans, SLA/waiver/snooze expiry, assignment,
--    deep links, audit_log + outbox events, dashboard summary and the
--    complete Settings door. Ten domains, seven rule types, deduplicated
--    findings, keyset paging with no cap. The AI advisory layer of
--    sections 6-7 never gates this engine: with AI off it runs unchanged.
--    Least privilege: new tables are owned by sham_definer, FORCE RLS,
--    no grant to the app roles (doors only), no policy widened, and no
--    pmis_definer right is added anywhere.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.data_gap_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{1,79}$'),
  domain text NOT NULL CHECK (domain IN ('sites','task_instances','register_records','register_links','document_slots','document_files','site_gate_state','approvals','users','assignments')),
  rule_type text NOT NULL CHECK (rule_type IN ('required_missing','stale','inconsistent','orphan_link','expired','unassigned','overdue')),
  field_code text CHECK (field_code IS NULL OR field_code ~ '^[a-z][a-z0-9_]{0,79}$'),
  title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 2 AND 200),
  title_ar text,
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
  sla_hours integer NOT NULL DEFAULT 72 CHECK (sla_hours >= 1),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid, updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.data_gap_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('scheduled','event','manual','rescan')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','off')),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scope) = 'object'),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  requested_by uuid,
  queued_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz, finished_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.data_gap_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES public.data_gap_rules (id) ON DELETE CASCADE,
  dedup_key text NOT NULL UNIQUE CHECK (char_length(dedup_key) BETWEEN 1 AND 300),
  domain text NOT NULL, rule_type text NOT NULL, field_code text,
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z0-9_]{1,59}$'),
  entity_id text NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 200),
  site_id uuid, region_id integer,
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','snoozed','resolved','waived')),
  assignee_id uuid, deep_link text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz, sla_breached_at timestamptz,
  acknowledged_at timestamptz, acknowledged_by uuid,
  snoozed_until timestamptz, waived_until timestamptz, waiver_reason text,
  resolved_at timestamptz, resolved_by uuid, resolution text,
  last_scan_id uuid REFERENCES public.data_gap_scans (id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_gap_findings_keyset ON public.data_gap_findings (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS data_gap_findings_status ON public.data_gap_findings (status, severity, domain);
CREATE INDEX IF NOT EXISTS data_gap_findings_assignee ON public.data_gap_findings (assignee_id, status);
CREATE INDEX IF NOT EXISTS data_gap_findings_entity ON public.data_gap_findings (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS data_gap_scans_keyset ON public.data_gap_scans (queued_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS public.data_gap_finding_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  finding_id uuid NOT NULL REFERENCES public.data_gap_findings (id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]{1,59}$'),
  actor_id uuid, reason text,
  before jsonb, after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_gap_finding_events_finding ON public.data_gap_finding_events (finding_id, at, id);

-- FORCE RLS, least privilege: the definer owner works through the doors;
-- a signed-in assignee may read their own findings; nobody else reads the
-- tables directly and the app roles hold no table grant at all.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_gap_rules','data_gap_scans','data_gap_findings','data_gap_finding_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS dg_owner ON public.%I', t);
    EXECUTE format('CREATE POLICY dg_owner ON public.%I FOR ALL TO sham_definer USING (current_user = ''sham_definer'') WITH CHECK (current_user = ''sham_definer'')', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    END IF;
  END LOOP;
  DROP POLICY IF EXISTS dg_assignee_read ON public.data_gap_findings;
  CREATE POLICY dg_assignee_read ON public.data_gap_findings FOR SELECT TO sham_app
    USING (public.app_actor() IS NOT NULL AND assignee_id = public.app_actor());
  -- Narrow read-only rights the engine owner needs on the ten domains and
  -- the settings/audit stores it writes through their own doors.
  FOREACH t IN ARRAY ARRAY['sites','task_instances','register_records','register_links','document_slots',
      'document_files','site_gate_state','workflow_steps','users','user_role_assignments',
      'document_types','task_definitions','register_definitions','regions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT SELECT ON public.%I TO sham_definer', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.settings TO sham_definer;
    GRANT INSERT ON public.audit_log TO sham_definer;
    GRANT SELECT, UPDATE ON public.automation_event_outbox TO sham_definer;
  END IF;
END $$;

-- Data-reset catalogue: rules are configuration (keep); findings, scans
-- and their events are operational data (delete with the reset).
DO $$ BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('data_gap_rules', 'keep', NULL, NULL, 0, NULL,
      '202701021245 data_gaps engine rules are configuration');
    PERFORM public.cat_reset_table_upsert('data_gap_finding_events', 'delete', NULL, NULL, 10, 'data_gap_findings',
      '202701021245 data_gaps finding lifecycle events');
    PERFORM public.cat_reset_table_upsert('data_gap_findings', 'delete', NULL, NULL, 20, NULL,
      '202701021245 data_gaps findings are operational data');
    PERFORM public.cat_reset_table_upsert('data_gap_scans', 'delete', NULL, NULL, 30, NULL,
      '202701021245 data_gaps scan runs are operational data');
  END IF;
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('data_gaps', 'Data gaps engine scan', 'فحص محرك نواقص البيانات', 'hourly')
ON CONFLICT (code) DO NOTHING;

-- 9. Complete engine settings: one guarded settings key, strict write
--    door with If-Match version, reason, step-up at the API and audit.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('data_gaps.engine',
  '{"enabled":true,"scheduled_scans":true,"event_scans":true,"scan_interval_hours":24,"notify_assignee":true,"notify_on_sla_breach":true,"default_sla_hours":72,"waiver_max_days":90,"snooze_max_days":30,"default_assignee_id":null,"domains":["sites","task_instances","register_records","register_links","document_slots","document_files","site_gate_state","approvals","users","assignments"],"rule_types":["required_missing","stale","inconsistent","orphan_link","expired","unassigned","overdue"]}'::jsonb,
  '202701021245 data_gaps engine settings. Changed only through admin_set_data_gaps.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
VALUES
  ('data_gaps.engine', 'data', 'object', '{"enabled":true}'::jsonb, 'admin_set_data_gaps', '/settings/data/data-gaps',
   'Data gaps engine: scheduled and event scans, SLA, waiver and snooze ceilings, domains and rule types.', '202701021245 data_gaps engine', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_data_gaps ON public.settings;
DROP TRIGGER IF EXISTS b_settings_data_gaps_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_data_gaps_delete ON public.settings;
CREATE TRIGGER b_settings_data_gaps BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'data_gaps.engine') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_data_gaps_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'data_gaps.engine' OR NEW.key = 'data_gaps.engine') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_data_gaps_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'data_gaps.engine') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.data_gaps_domains() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['sites','task_instances','register_records','register_links','document_slots',
               'document_files','site_gate_state','approvals','users','assignments']
$$;
CREATE OR REPLACE FUNCTION public.data_gaps_rule_types() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['required_missing','stale','inconsistent','orphan_link','expired','unassigned','overdue']
$$;

CREATE OR REPLACE FUNCTION public.data_gaps_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled":true,"scheduled_scans":true,"event_scans":true,"scan_interval_hours":24,"notify_assignee":true,"notify_on_sla_breach":true,"default_sla_hours":72,"waiver_max_days":90,"snooze_max_days":30,"default_assignee_id":null}'::jsonb
    || jsonb_build_object('domains', to_jsonb(public.data_gaps_domains()), 'rule_types', to_jsonb(public.data_gaps_rule_types()));
  out jsonb := '{}'::jsonb; k text; bad text; arr jsonb; el jsonb; allowed text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The data gaps settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled','scheduled_scans','event_scans','scan_interval_hours','notify_assignee',
       'notify_on_sla_breach','default_sla_hours','waiver_max_days','snooze_max_days','default_assignee_id','domains','rule_types');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','scheduled_scans','event_scans','notify_assignee','notify_on_sla_breach'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['scan_interval_hours','default_sla_hours','waiver_max_days','snooze_max_days'] LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric) AND (p ->> k)::numeric >= 1 THEN
      out := out || jsonb_build_object(k, (p ->> k)::bigint);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number of at least 1, with no upper cap.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF p -> 'default_assignee_id' IS NULL OR p -> 'default_assignee_id' = 'null'::jsonb THEN
    out := out || jsonb_build_object('default_assignee_id', 'null'::jsonb);
  ELSIF jsonb_typeof(p -> 'default_assignee_id') = 'string'
        AND (p ->> 'default_assignee_id') ~ '^[0-9a-fA-F-]{36}$'
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (p ->> 'default_assignee_id')::uuid AND u.deleted_at IS NULL AND u.status = 'active') THEN
    out := out || jsonb_build_object('default_assignee_id', p -> 'default_assignee_id');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/default_assignee_id', 'invalid', 'default_assignee_id is an existing user or null.');
  ELSE out := out || jsonb_build_object('default_assignee_id', 'null'::jsonb); END IF;
  FOREACH k IN ARRAY ARRAY['domains','rule_types'] LOOP
    allowed := CASE WHEN k = 'domains' THEN public.data_gaps_domains() ELSE public.data_gaps_rule_types() END;
    arr := '[]'::jsonb;
    IF jsonb_typeof(p -> k) = 'array' THEN
      FOR el IN SELECT value FROM jsonb_array_elements(p -> k) LOOP
        IF jsonb_typeof(el) = 'string' AND (el #>> '{}') = ANY (allowed) AND NOT arr @> jsonb_build_array(el) THEN
          arr := arr || jsonb_build_array(el);
        ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('Each value is one of: %s, once.', array_to_string(allowed, ', ')));
        END IF;
      END LOOP;
      out := out || jsonb_build_object(k, arr);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a list.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.data_gaps_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.data_gaps_normalize((SELECT value FROM public.settings WHERE key = 'data_gaps.engine'), false)
$$;

CREATE OR REPLACE FUNCTION public.data_gap_audit(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text, p_site uuid DEFAULT NULL, p_region integer DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid bigint;
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
  VALUES (p_action, p_entity_type, left(p_entity_id, 200), p_site, p_region, p_before, p_after,
          left(coalesce(p_reason, ''), 2000), coalesce(public.app_actor(), public.system_user_id()))
  RETURNING audit_log.id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.data_gaps_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.data_gap_can_view() THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'data_gaps.engine';
  RETURN public.data_gaps_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('data_gaps.engine'),
    'domains_catalogue', to_jsonb(public.data_gaps_domains()),
    'rule_types_catalogue', to_jsonb(public.data_gaps_rule_types()),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_data_gaps(p_body jsonb, p_reason text, p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.data_gaps_normalize(p_body, true);
  PERFORM 1 FROM public.settings WHERE key = 'data_gaps.engine' FOR UPDATE;
  cur := public.data_gaps_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('data_gaps.engine') THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the data gaps settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'data_gaps.engine';
  PERFORM public.data_gap_audit('data_gaps_settings_update', 'setting', 'data_gaps.engine', cur, nxt, btrim(p_reason));
  RETURN public.data_gaps_state();
END $$;

-- 10. Candidate gaps of the ten domains. One set-based reader: every row
--     is (rule_type, field, entity_type/entity_id, site, region, assignee,
--     deep link, detail, age in days). p_entity_id scopes an event scan to
--     one entity; NULL scans the whole domain. No cap anywhere: the scan
--     joins candidates to the enabled rules and deduplicates by key.
CREATE OR REPLACE FUNCTION public.data_gap_candidates(p_domain text, p_entity_id text DEFAULT NULL)
RETURNS TABLE (rule_type text, field_code text, entity_type text, entity_id text,
               site_id uuid, region_id integer, assignee_id uuid, deep_link text,
               detail jsonb, age_days numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_domain = 'sites' THEN
    RETURN QUERY
      SELECT 'required_missing', f.field_code, 'site', s.id::text, s.id, s.region_id, NULL::uuid,
             '/sites/' || s.id::text, jsonb_build_object('site_code', s.site_code, 'field', f.field_code),
             extract(epoch FROM now() - s.created_at) / 86400
        FROM public.sites s
        CROSS JOIN LATERAL (VALUES
          ('delivery_scenario', s.delivery_scenario IS NULL),
          ('latitude', s.latitude IS NULL), ('longitude', s.longitude IS NULL),
          ('address', coalesce(btrim(s.address), '') = ''),
          ('site_type', coalesce(btrim(s.site_type), '') = ''),
          ('sub_region', coalesce(btrim(s.sub_region), '') = ''),
          ('cluster_id', s.cluster_id IS NULL),
          ('name_ar', coalesce(btrim(s.name_ar), '') = '')) AS f(field_code, missing)
       WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled' AND f.missing
         AND (p_entity_id IS NULL OR s.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'dates', 'site', s.id::text, s.id, s.region_id, NULL::uuid,
             '/sites/' || s.id::text,
             jsonb_build_object('site_code', s.site_code, 'rf_survey_date', s.rf_survey_date, 'acquisition_date', s.acquisition_date),
             extract(epoch FROM now() - s.updated_at) / 86400
        FROM public.sites s
       WHERE s.is_active AND s.rf_survey_date IS NOT NULL AND s.acquisition_date IS NOT NULL
         AND s.rf_survey_date < s.acquisition_date
         AND (p_entity_id IS NULL OR s.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'updated_at', 'site', s.id::text, s.id, s.region_id, NULL::uuid,
             '/sites/' || s.id::text, jsonb_build_object('site_code', s.site_code, 'overall_status', s.overall_status),
             extract(epoch FROM now() - s.updated_at) / 86400
        FROM public.sites s
       WHERE s.is_active AND s.overall_status IN ('not_started','in_progress','on_hold')
         AND (p_entity_id IS NULL OR s.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'project_id', 'site', s.id::text, s.id, s.region_id, NULL::uuid,
             '/sites/' || s.id::text, jsonb_build_object('site_code', s.site_code),
             extract(epoch FROM now() - s.created_at) / 86400
        FROM public.sites s
       WHERE s.is_active AND s.project_id IS NULL AND s.overall_status IS DISTINCT FROM 'cancelled'
         AND (p_entity_id IS NULL OR s.id::text = p_entity_id);
  ELSIF p_domain = 'task_instances' THEN
    RETURN QUERY
      SELECT 'required_missing', 'actual_date', 'task_instance', ti.id::text, ti.site_id, ti.region_id,
             ti.ball_in_court_user_id, '/sites/' || ti.site_id::text || '?task=' || ti.id::text,
             jsonb_build_object('task_code', td.code, 'state', ti.state),
             extract(epoch FROM now() - ti.updated_at) / 86400
        FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
       WHERE ti.actual_date IS NULL AND NOT ti.is_na AND ti.state NOT IN ('na','skipped')
         AND EXISTS (SELECT 1 FROM public.task_predecessors tp
                      JOIN public.task_instances si ON si.site_id = ti.site_id
                       AND si.task_def_id = tp.task_def_id AND si.actual_date IS NOT NULL
                     WHERE tp.predecessor_id = ti.task_def_id)
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'dates', 'task_instance', ti.id::text, ti.site_id, ti.region_id,
             ti.ball_in_court_user_id, '/sites/' || ti.site_id::text || '?task=' || ti.id::text,
             jsonb_build_object('planned_date', ti.planned_date, 'actual_date', ti.actual_date, 'submitted_date', ti.submitted_date),
             extract(epoch FROM now() - ti.updated_at) / 86400
        FROM public.task_instances ti
       WHERE ((ti.actual_start IS NOT NULL AND ti.actual_date IS NOT NULL AND ti.actual_date < ti.actual_start)
           OR (ti.submitted_date IS NOT NULL AND ti.approved_date IS NOT NULL AND ti.approved_date < ti.submitted_date))
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'ball_in_court', 'task_instance', ti.id::text, ti.site_id, ti.region_id, NULL::uuid,
             '/sites/' || ti.site_id::text || '?task=' || ti.id::text,
             jsonb_build_object('state', ti.state), extract(epoch FROM now() - ti.level_opened_at) / 86400
        FROM public.task_instances ti
       WHERE ti.state IN ('open','entry','in_review','in_approval')
         AND ti.ball_in_court_user_id IS NULL AND ti.ball_in_court_group_id IS NULL
         AND ti.ball_in_court_role_id IS NULL AND ti.external_party_id IS NULL
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'overdue', 'due_date', 'task_instance', ti.id::text, ti.site_id, ti.region_id,
             ti.ball_in_court_user_id, '/sites/' || ti.site_id::text || '?task=' || ti.id::text,
             jsonb_build_object('due_date', ti.due_date, 'state', ti.state),
             extract(epoch FROM now() - ti.due_date) / 86400
        FROM public.task_instances ti
       WHERE ti.due_date IS NOT NULL AND ti.due_date < now()
         AND ti.state NOT IN ('approved','na','skipped')
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'updated_at', 'task_instance', ti.id::text, ti.site_id, ti.region_id,
             ti.ball_in_court_user_id, '/sites/' || ti.site_id::text || '?task=' || ti.id::text,
             jsonb_build_object('state', ti.state), extract(epoch FROM now() - ti.updated_at) / 86400
        FROM public.task_instances ti
       WHERE ti.state IN ('open','entry','in_review','in_approval','rejected')
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id);
  ELSIF p_domain = 'register_records' THEN
    RETURN QUERY
      SELECT 'required_missing', 'data', 'register_record', r.id::text, r.site_id, r.region_id,
             r.ball_in_court_user_id, '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', r.register_key, 'state', r.state),
             extract(epoch FROM now() - r.created_at) / 86400
        FROM public.register_records r
       WHERE r.is_current AND r.state <> 'voided' AND (r.data IS NULL OR r.data = '{}'::jsonb)
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id)
      UNION ALL
      SELECT 'orphan_link', 'site_id', 'register_record', r.id::text, NULL::uuid, r.region_id,
             r.ball_in_court_user_id, '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', r.register_key, 'site_id', r.site_id),
             extract(epoch FROM now() - r.created_at) / 86400
        FROM public.register_records r
       WHERE r.is_current AND r.state <> 'voided' AND r.site_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = r.site_id)
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'dates', 'register_record', r.id::text, r.site_id, r.region_id,
             r.ball_in_court_user_id, '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('submitted_at', r.submitted_at, 'approved_at', r.approved_at, 'void_reason', r.void_reason),
             extract(epoch FROM now() - r.updated_at) / 86400
        FROM public.register_records r
       WHERE r.is_current AND ((r.approved_at IS NOT NULL AND r.submitted_at IS NOT NULL AND r.approved_at < r.submitted_at)
           OR (r.state = 'voided' AND coalesce(btrim(r.void_reason), '') = ''))
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'ball_in_court', 'register_record', r.id::text, r.site_id, r.region_id, NULL::uuid,
             '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', r.register_key, 'state', r.state),
             extract(epoch FROM now() - coalesce(r.level_opened_at, r.updated_at)) / 86400
        FROM public.register_records r
       WHERE r.is_current AND r.state IN ('entry','in_review','in_approval') AND r.ball_in_court_user_id IS NULL
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'updated_at', 'register_record', r.id::text, r.site_id, r.region_id,
             r.ball_in_court_user_id, '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', r.register_key, 'state', r.state),
             extract(epoch FROM now() - r.updated_at) / 86400
        FROM public.register_records r
       WHERE r.is_current AND r.state IN ('entry','in_review','in_approval')
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id);
  ELSIF p_domain = 'register_links' THEN
    RETURN QUERY
      SELECT 'orphan_link', k.field_code, 'register_record', r.id::text, r.site_id, r.region_id,
             r.ball_in_court_user_id, '/registers/' || k.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', k.register_key, 'field', k.field_code,
                                'target_register', k.target_register, 'value', r.data ->> k.field_code),
             extract(epoch FROM now() - r.updated_at) / 86400
        FROM public.register_links k
        JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
       WHERE k.is_active AND coalesce(r.data ->> k.field_code, '') <> ''
         AND NOT EXISTS (SELECT 1 FROM public.register_records y
                          WHERE y.register_key = k.target_register AND y.entity_id::text = r.data ->> k.field_code
                            AND y.is_current AND y.state <> 'voided')
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', k.field_code, 'register_link', k.register_key || ':' || k.field_code, NULL::uuid, NULL::integer,
             NULL::uuid, '/settings/registers/site-hub',
             jsonb_build_object('register_key', k.register_key, 'field', k.field_code, 'enforce', k.enforce),
             0::numeric
        FROM public.register_links k
       WHERE k.is_active AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.target_register AND d.is_active)
         AND (p_entity_id IS NULL OR k.register_key || ':' || k.field_code = p_entity_id);
  ELSIF p_domain = 'document_slots' THEN
    RETURN QUERY
      SELECT 'required_missing', dt.code, 'document_slot', ds.id::text, ds.site_id, ds.region_id, NULL::uuid,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('doc_type', dt.code, 'status', ds.status),
             extract(epoch FROM now() - ds.created_at) / 86400
        FROM public.document_slots ds JOIN public.document_types dt ON dt.id = ds.doc_type_id
       WHERE dt.is_mandatory AND ds.status IN ('missing','rejected')
         AND (p_entity_id IS NULL OR ds.id::text = p_entity_id)
      UNION ALL
      SELECT 'expired', 'valid_to', 'document_slot', ds.id::text, ds.site_id, ds.region_id, NULL::uuid,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('valid_to', ds.valid_to, 'status', ds.status),
             extract(epoch FROM now() - ds.valid_to) / 86400
        FROM public.document_slots ds
       WHERE ds.valid_to IS NOT NULL AND ds.valid_to < now() AND ds.status IN ('uploaded','in_review','approved')
         AND (p_entity_id IS NULL OR ds.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'status', 'document_slot', ds.id::text, ds.site_id, ds.region_id, NULL::uuid,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('status', ds.status), extract(epoch FROM now() - ds.updated_at) / 86400
        FROM public.document_slots ds
       WHERE ds.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM public.document_files df WHERE df.slot_id = ds.id AND df.is_current AND df.withdrawn_at IS NULL)
         AND (p_entity_id IS NULL OR ds.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'status', 'document_slot', ds.id::text, ds.site_id, ds.region_id, NULL::uuid,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('status', ds.status), extract(epoch FROM now() - ds.updated_at) / 86400
        FROM public.document_slots ds
       WHERE ds.status IN ('missing','uploaded','in_review','rejected')
         AND (p_entity_id IS NULL OR ds.id::text = p_entity_id);
  ELSIF p_domain = 'document_files' THEN
    RETURN QUERY
      SELECT 'required_missing', f.field_code, 'document_file', df.id::text, ds.site_id, ds.region_id, df.uploaded_by,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('field', f.field_code, 'original_name', df.original_name),
             extract(epoch FROM now() - df.uploaded_at) / 86400
        FROM public.document_files df JOIN public.document_slots ds ON ds.id = df.slot_id
        CROSS JOIN LATERAL (VALUES
          ('capture_date', df.capture_date IS NULL AND NOT df.unknown_capture_date),
          ('sha256', coalesce(btrim(df.sha256), '') = ''),
          ('approved_date', ds.status = 'approved' AND df.approved_date IS NULL)) AS f(field_code, missing)
       WHERE df.is_current AND df.withdrawn_at IS NULL AND f.missing
         AND (p_entity_id IS NULL OR df.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'size_bytes', 'document_file', df.id::text, ds.site_id, ds.region_id, df.uploaded_by,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('size_bytes', df.size_bytes, 'mime_type', df.mime_type),
             extract(epoch FROM now() - df.uploaded_at) / 86400
        FROM public.document_files df JOIN public.document_slots ds ON ds.id = df.slot_id
       WHERE df.is_current AND df.withdrawn_at IS NULL AND (df.size_bytes <= 0 OR coalesce(btrim(df.mime_type), '') = '')
         AND (p_entity_id IS NULL OR df.id::text = p_entity_id)
      UNION ALL
      SELECT 'orphan_link', 'superseded_by', 'document_file', df.id::text, ds.site_id, ds.region_id, df.uploaded_by,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('superseded_by', df.superseded_by),
             extract(epoch FROM now() - df.uploaded_at) / 86400
        FROM public.document_files df JOIN public.document_slots ds ON ds.id = df.slot_id
       WHERE df.superseded_by IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.document_files y WHERE y.id = df.superseded_by)
         AND (p_entity_id IS NULL OR df.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'uploaded_at', 'document_file', df.id::text, ds.site_id, ds.region_id, df.uploaded_by,
             '/sites/' || ds.site_id::text || '?slot=' || ds.id::text,
             jsonb_build_object('slot_status', ds.status), extract(epoch FROM now() - df.uploaded_at) / 86400
        FROM public.document_files df JOIN public.document_slots ds ON ds.id = df.slot_id
       WHERE df.is_current AND df.withdrawn_at IS NULL AND ds.status IN ('uploaded','in_review')
         AND (p_entity_id IS NULL OR df.id::text = p_entity_id);
  ELSIF p_domain = 'site_gate_state' THEN
    RETURN QUERY
      SELECT 'required_missing', f.field_code, 'site_gate', g.site_id::text || ':' || g.gate_code, g.site_id, s.region_id, NULL::uuid,
             '/sites/' || g.site_id::text, jsonb_build_object('gate_code', g.gate_code, 'field', f.field_code),
             extract(epoch FROM now() - g.since) / 86400
        FROM public.site_gate_state g JOIN public.sites s ON s.id = g.site_id
        CROSS JOIN LATERAL (VALUES
          ('status', coalesce(btrim(g.status), '') = ''),
          ('gate_date', g.is_open AND g.gate_date IS NULL)) AS f(field_code, missing)
       WHERE f.missing AND (p_entity_id IS NULL OR g.site_id::text || ':' || g.gate_code = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'is_open', 'site_gate', g.site_id::text || ':' || g.gate_code, g.site_id, s.region_id, NULL::uuid,
             '/sites/' || g.site_id::text,
             jsonb_build_object('gate_code', g.gate_code, 'is_open', g.is_open, 'status', g.status),
             extract(epoch FROM now() - g.since) / 86400
        FROM public.site_gate_state g JOIN public.sites s ON s.id = g.site_id
       WHERE ((g.is_open AND lower(coalesce(g.status, '')) IN ('closed','blocked','failed'))
          OR (NOT g.is_open AND lower(coalesce(g.status, '')) IN ('open','passed','approved')))
         AND (p_entity_id IS NULL OR g.site_id::text || ':' || g.gate_code = p_entity_id)
      UNION ALL
      SELECT 'overdue', 'since', 'site_gate', g.site_id::text || ':' || g.gate_code, g.site_id, s.region_id, NULL::uuid,
             '/sites/' || g.site_id::text, jsonb_build_object('gate_code', g.gate_code, 'status', g.status),
             extract(epoch FROM now() - g.since) / 86400
        FROM public.site_gate_state g JOIN public.sites s ON s.id = g.site_id
       WHERE NOT g.is_open AND s.is_active
         AND (p_entity_id IS NULL OR g.site_id::text || ':' || g.gate_code = p_entity_id);
  ELSIF p_domain = 'approvals' THEN
    RETURN QUERY
      SELECT 'overdue', 'level_opened_at', 'approval', ti.id::text, ti.site_id, ti.region_id,
             ti.ball_in_court_user_id, '/approvals?task=' || ti.id::text,
             jsonb_build_object('state', ti.state, 'level', ti.current_level, 'levels_required', ti.levels_required),
             extract(epoch FROM now() - ti.level_opened_at) / 86400
        FROM public.task_instances ti
       WHERE ti.state IN ('in_review','in_approval')
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'holder', 'approval', ti.id::text, ti.site_id, ti.region_id, NULL::uuid,
             '/approvals?task=' || ti.id::text, jsonb_build_object('state', ti.state),
             extract(epoch FROM now() - ti.level_opened_at) / 86400
        FROM public.task_instances ti
       WHERE ti.state IN ('in_review','in_approval')
         AND ti.ball_in_court_user_id IS NULL AND ti.ball_in_court_group_id IS NULL AND ti.ball_in_court_role_id IS NULL
         AND (p_entity_id IS NULL OR ti.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'self_approval', 'approval', ws.id::text, ti.site_id, ti.region_id, ws.acted_by,
             '/approvals?task=' || ti.id::text,
             jsonb_build_object('task_id', ti.id, 'level', ws.level, 'action', ws.action),
             extract(epoch FROM now() - ws.created_at) / 86400
        FROM public.workflow_steps ws JOIN public.task_instances ti ON ti.id = ws.task_id
       WHERE ws.self_approval AND NOT ws.admin_override
         AND (p_entity_id IS NULL OR ws.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'level_opened_at', 'approval', r.id::text, r.site_id, r.region_id,
             r.ball_in_court_user_id, '/registers/' || r.register_key || '?record=' || r.entity_id::text,
             jsonb_build_object('register_key', r.register_key, 'state', r.state),
             extract(epoch FROM now() - coalesce(r.level_opened_at, r.updated_at)) / 86400
        FROM public.register_records r
       WHERE r.is_current AND r.state IN ('in_review','in_approval')
         AND (p_entity_id IS NULL OR r.id::text = p_entity_id);
  ELSIF p_domain = 'users' THEN
    RETURN QUERY
      SELECT 'required_missing', f.field_code, 'user', u.id::text, NULL::uuid, NULL::integer, u.manager_id,
             '/settings/users?user=' || u.id::text, jsonb_build_object('field', f.field_code, 'status', u.status),
             extract(epoch FROM now() - u.created_at) / 86400
        FROM public.users u
        CROSS JOIN LATERAL (VALUES
          ('email', coalesce(btrim(u.email), '') = ''),
          ('display_name', coalesce(btrim(u.display_name), '') = ''),
          ('phone', coalesce(btrim(u.phone), '') = ''),
          ('manager_id', u.manager_id IS NULL),
          ('department_id', u.department_id IS NULL),
          ('employee_id', coalesce(btrim(u.employee_id), '') = '')) AS f(field_code, missing)
       WHERE u.deleted_at IS NULL AND u.status = 'active' AND f.missing
         AND (p_entity_id IS NULL OR u.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'status', 'user', u.id::text, NULL::uuid, NULL::integer, u.manager_id,
             '/settings/users?user=' || u.id::text, jsonb_build_object('status', u.status, 'deleted_at', u.deleted_at),
             extract(epoch FROM now() - u.updated_at) / 86400
        FROM public.users u
       WHERE ((u.deleted_at IS NOT NULL AND u.status = 'active')
          OR (u.manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users m WHERE m.id = u.manager_id AND m.deleted_at IS NULL)))
         AND (p_entity_id IS NULL OR u.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'last_login_at', 'user', u.id::text, NULL::uuid, NULL::integer, u.manager_id,
             '/settings/users?user=' || u.id::text, jsonb_build_object('last_login_at', u.last_login_at),
             extract(epoch FROM now() - coalesce(u.last_login_at, u.created_at)) / 86400
        FROM public.users u
       WHERE u.deleted_at IS NULL AND u.status = 'active'
         AND (p_entity_id IS NULL OR u.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'status', 'user', u.id::text, NULL::uuid, NULL::integer, u.manager_id,
             '/settings/users?user=' || u.id::text, jsonb_build_object('status', u.status),
             extract(epoch FROM now() - u.created_at) / 86400
        FROM public.users u
       WHERE u.deleted_at IS NULL AND u.status = 'pending_assignment'
         AND (p_entity_id IS NULL OR u.id::text = p_entity_id);
  ELSIF p_domain = 'assignments' THEN
    RETURN QUERY
      SELECT 'expired', 'valid_to', 'assignment', a.id::text, NULL::uuid, NULL::integer, a.assigned_by,
             '/settings/users?user=' || a.user_id::text,
             jsonb_build_object('user_id', a.user_id, 'valid_to', a.valid_to),
             extract(epoch FROM now() - a.valid_to) / 86400
        FROM public.user_role_assignments a JOIN public.users u ON u.id = a.user_id
       WHERE a.valid_to IS NOT NULL AND a.valid_to < now() AND u.deleted_at IS NULL AND u.status = 'active'
         AND (p_entity_id IS NULL OR a.id::text = p_entity_id)
      UNION ALL
      SELECT 'inconsistent', 'validity', 'assignment', a.id::text, NULL::uuid, NULL::integer, a.assigned_by,
             '/settings/users?user=' || a.user_id::text,
             jsonb_build_object('valid_from', a.valid_from, 'valid_to', a.valid_to),
             extract(epoch FROM now() - a.assigned_at) / 86400
        FROM public.user_role_assignments a
       WHERE a.valid_to IS NOT NULL AND a.valid_to < a.valid_from
         AND (p_entity_id IS NULL OR a.id::text = p_entity_id)
      UNION ALL
      SELECT 'required_missing', 'assigned_by', 'assignment', a.id::text, NULL::uuid, NULL::integer, NULL::uuid,
             '/settings/users?user=' || a.user_id::text, jsonb_build_object('user_id', a.user_id),
             extract(epoch FROM now() - a.assigned_at) / 86400
        FROM public.user_role_assignments a
       WHERE a.assigned_by IS NULL AND (p_entity_id IS NULL OR a.id::text = p_entity_id)
      UNION ALL
      SELECT 'unassigned', 'assignment', 'user', u.id::text, NULL::uuid, NULL::integer, u.manager_id,
             '/settings/users?user=' || u.id::text, jsonb_build_object('status', u.status),
             extract(epoch FROM now() - u.created_at) / 86400
        FROM public.users u
       WHERE u.deleted_at IS NULL AND u.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                          WHERE a.user_id = u.id AND a.valid_from <= now()
                            AND (a.valid_to IS NULL OR a.valid_to >= now()))
         AND (p_entity_id IS NULL OR u.id::text = p_entity_id)
      UNION ALL
      SELECT 'stale', 'assigned_at', 'assignment', a.id::text, NULL::uuid, NULL::integer, a.assigned_by,
             '/settings/users?user=' || a.user_id::text, jsonb_build_object('user_id', a.user_id),
             extract(epoch FROM now() - a.assigned_at) / 86400
        FROM public.user_role_assignments a
       WHERE a.valid_to IS NULL AND (p_entity_id IS NULL OR a.id::text = p_entity_id);
  END IF;
END $$;

-- 11. Default rules: one enabled rule per domain/rule-type pair the
--     candidate reader produces, authored by the System actor, inserted
--     only when absent (an admin edit or switch-off is never touched).
CREATE OR REPLACE FUNCTION public.data_gap_seed_rules() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE author uuid; n integer := 0; d record;
BEGIN
  author := public.system_user_id();
  FOR d IN SELECT * FROM (VALUES
    ('sites-required','sites','required_missing',NULL,'Site data to complete','بيانات موقع تحتاج استكمالاً','high',72,'{}'),
    ('sites-inconsistent','sites','inconsistent','dates','Site dates out of order','تواريخ موقع غير متسقة','medium',72,'{}'),
    ('sites-stale','sites','stale','updated_at','Site without movement','موقع بلا حركة','medium',168,'{"min_age_days":30}'),
    ('sites-unassigned','sites','unassigned','project_id','Site without a project','موقع بلا مشروع','medium',72,'{}'),
    ('tasks-required','task_instances','required_missing','actual_date','Task actual date missing','تاريخ فعلي مفقود لمهمة','high',48,'{}'),
    ('tasks-inconsistent','task_instances','inconsistent','dates','Task dates out of order','تواريخ مهمة غير متسقة','medium',72,'{}'),
    ('tasks-unassigned','task_instances','unassigned','ball_in_court','Task without a holder','مهمة بلا مسؤول','high',24,'{}'),
    ('tasks-overdue','task_instances','overdue','due_date','Task past its due date','مهمة تجاوزت تاريخها','high',24,'{"min_age_days":0}'),
    ('tasks-stale','task_instances','stale','updated_at','Task without movement','مهمة بلا حركة','medium',168,'{"min_age_days":14}'),
    ('records-required','register_records','required_missing','data','Register record without data','سجل بلا بيانات','high',72,'{}'),
    ('records-orphan','register_records','orphan_link','site_id','Register record site missing','موقع سجل مفقود','critical',24,'{}'),
    ('records-inconsistent','register_records','inconsistent','dates','Register record inconsistent','سجل غير متسق','medium',72,'{}'),
    ('records-unassigned','register_records','unassigned','ball_in_court','Register record without a holder','سجل بلا مسؤول','high',24,'{}'),
    ('records-stale','register_records','stale','updated_at','Register record without movement','سجل بلا حركة','medium',168,'{"min_age_days":14}'),
    ('links-orphan','register_links','orphan_link',NULL,'Broken register link','رابط سجل مكسور','critical',24,'{}'),
    ('links-inconsistent','register_links','inconsistent',NULL,'Register link target inactive','هدف رابط سجل غير فعال','medium',72,'{}'),
    ('slots-required','document_slots','required_missing',NULL,'Mandatory document missing','مستند إلزامي مفقود','high',72,'{}'),
    ('slots-expired','document_slots','expired','valid_to','Document validity expired','انتهت صلاحية مستند','high',24,'{"min_age_days":0}'),
    ('slots-inconsistent','document_slots','inconsistent','status','Approved slot without a file','خانة معتمدة بلا ملف','critical',24,'{}'),
    ('slots-stale','document_slots','stale','status','Document slot waiting','خانة مستند منتظرة','medium',168,'{"min_age_days":14}'),
    ('files-required','document_files','required_missing',NULL,'Document file data missing','بيانات ملف مستند مفقودة','medium',72,'{}'),
    ('files-inconsistent','document_files','inconsistent','size_bytes','Document file inconsistent','ملف مستند غير متسق','high',48,'{}'),
    ('files-orphan','document_files','orphan_link','superseded_by','Document file link broken','رابط ملف مستند مكسور','medium',72,'{}'),
    ('files-stale','document_files','stale','uploaded_at','Document file awaiting review','ملف مستند بانتظار المراجعة','medium',72,'{"min_age_days":7}'),
    ('gates-required','site_gate_state','required_missing',NULL,'Site gate data missing','بيانات بوابة موقع مفقودة','medium',72,'{}'),
    ('gates-inconsistent','site_gate_state','inconsistent','is_open','Site gate state inconsistent','حالة بوابة موقع غير متسقة','high',48,'{}'),
    ('gates-overdue','site_gate_state','overdue','since','Site gate closed too long','بوابة موقع مغلقة منذ زمن','medium',168,'{"min_age_days":30}'),
    ('approvals-overdue','approvals','overdue','level_opened_at','Approval waiting too long','اعتماد منتظر منذ زمن','high',24,'{"min_age_days":3}'),
    ('approvals-unassigned','approvals','unassigned','holder','Approval without a holder','اعتماد بلا مسؤول','critical',12,'{}'),
    ('approvals-inconsistent','approvals','inconsistent','self_approval','Self approval without override','اعتماد ذاتي بلا تجاوز إداري','critical',24,'{}'),
    ('approvals-stale','approvals','stale','level_opened_at','Record approval waiting','اعتماد سجل منتظر','medium',72,'{"min_age_days":7}'),
    ('users-required','users','required_missing',NULL,'User data to complete','بيانات مستخدم تحتاج استكمالاً','medium',168,'{}'),
    ('users-inconsistent','users','inconsistent','status','User state inconsistent','حالة مستخدم غير متسقة','high',72,'{}'),
    ('users-stale','users','stale','last_login_at','User without sign-in','مستخدم بلا دخول','low',336,'{"min_age_days":90}'),
    ('users-unassigned','users','unassigned','status','User pending assignment','مستخدم بانتظار الإسناد','high',48,'{}'),
    ('assignments-expired','assignments','expired','valid_to','Assignment expired','انتهى إسناد','high',48,'{"min_age_days":0}'),
    ('assignments-inconsistent','assignments','inconsistent','validity','Assignment validity inconsistent','صلاحية إسناد غير متسقة','medium',72,'{}'),
    ('assignments-required','assignments','required_missing','assigned_by','Assignment author missing','منشئ إسناد مفقود','low',336,'{}'),
    ('assignments-unassigned','assignments','unassigned','assignment','Active user without assignment','مستخدم فعال بلا إسناد','critical',24,'{}'),
    ('assignments-stale','assignments','stale','assigned_at','Assignment never reviewed','إسناد لم يراجع','low',720,'{"min_age_days":365}')
  ) AS v(code, domain, rule_type, field_code, title_en, title_ar, severity, sla_hours, params) LOOP
    INSERT INTO public.data_gap_rules
      (code, domain, rule_type, field_code, title_en, title_ar, severity, sla_hours, params, enabled, created_by, updated_by)
    VALUES (d.code, d.domain, d.rule_type, d.field_code, d.title_en, d.title_ar, d.severity, d.sla_hours,
            d.params::jsonb, true, author, author)
    ON CONFLICT (code) DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
SELECT public.data_gap_seed_rules();

-- 12. Expiry + SLA sweep: snoozed/waived findings wake when their time
--     ends; an open finding past its due time breaches once, is audited,
--     emitted on the one outbox and notified to its assignee.
CREATE OR REPLACE FUNCTION public.data_gap_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.data_gaps_cfg(); woken int := 0; breached int := 0; f record;
BEGIN
  FOR f IN SELECT * FROM public.data_gap_findings
            WHERE (status = 'snoozed' AND snoozed_until <= now())
               OR (status = 'waived' AND waived_until IS NOT NULL AND waived_until <= now())
            ORDER BY id FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.data_gap_findings SET status = 'open', snoozed_until = NULL, waived_until = NULL,
           version = version + 1, updated_at = now() WHERE id = f.id;
    INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, before, after)
    VALUES (f.id, 'reopened', public.system_user_id(), 'snooze/waiver expired',
            jsonb_build_object('status', f.status), jsonb_build_object('status', 'open'));
    PERFORM public.data_gap_audit('data_gap_reopened', 'data_gap_finding', f.id::text,
      jsonb_build_object('status', f.status), jsonb_build_object('status', 'open'), 'snooze/waiver expired', f.site_id, f.region_id);
    woken := woken + 1;
  END LOOP;
  FOR f IN SELECT * FROM public.data_gap_findings
            WHERE status IN ('open','acknowledged') AND due_at IS NOT NULL AND due_at < now() AND sla_breached_at IS NULL
            ORDER BY id FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.data_gap_findings SET sla_breached_at = now(), version = version + 1, updated_at = now() WHERE id = f.id;
    INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, after)
    VALUES (f.id, 'sla_breached', public.system_user_id(), 'SLA due time passed',
            jsonb_build_object('due_at', f.due_at));
    PERFORM public.data_gap_audit('data_gap_sla_breached', 'data_gap_finding', f.id::text,
      NULL, jsonb_build_object('due_at', f.due_at, 'domain', f.domain, 'entity_type', f.entity_type, 'entity_id', f.entity_id),
      'SLA due time passed', f.site_id, f.region_id);
    PERFORM public.queue_enqueue('automation', 'data_gaps.sla_breached',
      jsonb_build_object('subject_id', f.id::text, 'finding_id', f.id::text, 'domain', f.domain,
                         'entity_type', f.entity_type, 'entity_id', f.entity_id),
      'data-gap-sla:' || f.id::text, f.assignee_id, 5, 'data_gaps');
    IF coalesce((cfg ->> 'notify_on_sla_breach')::boolean, true) AND f.assignee_id IS NOT NULL THEN
      PERFORM public.notify('data_gap_sla_breached', 'data_gap_finding', f.id, ARRAY[f.assignee_id],
        'Data gap past its SLA', f.domain || ' / ' || f.rule_type || ' / ' || coalesce(f.field_code, ''),
        '/settings/data/data-gaps?finding=' || f.id::text);
    END IF;
    breached := breached + 1;
  END LOOP;
  RETURN jsonb_build_object('woken', woken, 'sla_breached', breached);
END $$;

-- 13. The scan itself: candidates of the scoped domains join the enabled
--     rules; findings upsert by dedup key (never doubled), a resolved gap
--     that returns reopens, a waived/snoozed gap keeps its state until its
--     time ends, and a gap the scan no longer sees resolves automatically.
CREATE OR REPLACE FUNCTION public.data_gap_scan_run(p_trigger text, p_scope jsonb DEFAULT '{}'::jsonb,
  p_requested_by uuid DEFAULT NULL, p_scan_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.data_gaps_cfg();
  scan_id uuid := p_scan_id;
  domains text[]; entity_scope text := nullif(p_scope ->> 'entity_id', '');
  opened int := 0; seen int := 0; resolved int := 0; reopened int := 0;
  f record; counts jsonb;
BEGIN
  IF p_trigger NOT IN ('scheduled','event','manual','rescan') THEN
    RAISE EXCEPTION 'data_gap_scan_run: unknown trigger %', p_trigger USING ERRCODE = 'raise_exception';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    IF scan_id IS NOT NULL THEN
      UPDATE public.data_gap_scans SET status = 'off', finished_at = now() WHERE id = scan_id;
    END IF;
    RETURN jsonb_build_object('status', 'off', 'opened', 0, 'seen', 0, 'resolved', 0, 'reopened', 0);
  END IF;
  PERFORM public.data_gap_seed_rules();
  domains := ARRAY(SELECT x FROM jsonb_array_elements_text(coalesce(p_scope -> 'domains', cfg -> 'domains')) x
                    WHERE x = ANY (public.data_gaps_domains()));
  IF scan_id IS NULL THEN
    INSERT INTO public.data_gap_scans (trigger_kind, status, scope, requested_by, started_at)
    VALUES (p_trigger, 'running', coalesce(p_scope, '{}'::jsonb), coalesce(p_requested_by, public.app_actor()), now())
    RETURNING id INTO scan_id;
  ELSE
    UPDATE public.data_gap_scans SET status = 'running', started_at = now(), error = NULL WHERE id = scan_id;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('data_gaps.scan.' || array_to_string(domains, ',') || ':' || coalesce(entity_scope, '*')));

  CREATE TEMP TABLE dg_seen (dedup_key text PRIMARY KEY) ON COMMIT DROP;
  FOR f IN
    SELECT r.id AS rule_id, r.code, r.domain, r.severity, r.sla_hours, r.title_en,
           c.rule_type, c.field_code, c.entity_type, c.entity_id, c.site_id, c.region_id,
           coalesce(c.assignee_id, nullif(cfg ->> 'default_assignee_id', '')::uuid) AS assignee_id,
           c.deep_link, c.detail,
           r.code || ':' || c.entity_type || ':' || c.entity_id || ':' || coalesce(c.field_code, '-') AS dedup_key
      FROM public.data_gap_rules r
      JOIN LATERAL public.data_gap_candidates(r.domain, entity_scope) c
        ON c.rule_type = r.rule_type AND (r.field_code IS NULL OR r.field_code = c.field_code)
     WHERE r.enabled AND r.domain = ANY (domains)
       AND r.rule_type = ANY (SELECT jsonb_array_elements_text(cfg -> 'rule_types'))
       AND coalesce(c.age_days, 0) >= coalesce(nullif(r.params ->> 'min_age_days', '')::numeric, 0)
     ORDER BY r.code, c.entity_type, c.entity_id, c.field_code
  LOOP
    seen := seen + 1;
    INSERT INTO dg_seen (dedup_key) VALUES (f.dedup_key) ON CONFLICT DO NOTHING;
    DECLARE existing public.data_gap_findings%ROWTYPE;
    BEGIN
      SELECT * INTO existing FROM public.data_gap_findings WHERE dedup_key = f.dedup_key FOR UPDATE;
      IF existing.id IS NULL THEN
        INSERT INTO public.data_gap_findings
          (rule_id, dedup_key, domain, rule_type, field_code, entity_type, entity_id, site_id, region_id,
           severity, status, assignee_id, deep_link, detail, due_at, last_scan_id)
        VALUES (f.rule_id, f.dedup_key, f.domain, f.rule_type, f.field_code, f.entity_type, f.entity_id,
                f.site_id, f.region_id, f.severity, 'open', f.assignee_id, f.deep_link, f.detail,
                now() + make_interval(hours => f.sla_hours), scan_id)
        RETURNING * INTO existing;
        INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, after)
        VALUES (existing.id, 'opened', coalesce(p_requested_by, public.system_user_id()), p_trigger || ' scan',
                jsonb_build_object('domain', f.domain, 'rule_type', f.rule_type, 'field_code', f.field_code));
        PERFORM public.data_gap_audit('data_gap_opened', 'data_gap_finding', existing.id::text, NULL,
          jsonb_build_object('domain', f.domain, 'rule_type', f.rule_type, 'entity_type', f.entity_type,
                             'entity_id', f.entity_id, 'field_code', f.field_code, 'severity', f.severity),
          p_trigger || ' scan', f.site_id, f.region_id);
        PERFORM public.queue_enqueue('automation', 'data_gaps.finding_opened',
          jsonb_build_object('subject_id', existing.id::text, 'finding_id', existing.id::text, 'domain', f.domain,
                             'entity_type', f.entity_type, 'entity_id', f.entity_id),
          'data-gap-opened:' || existing.id::text || ':' || existing.first_seen_at::text, f.assignee_id, 5, 'data_gaps');
        IF coalesce((cfg ->> 'notify_assignee')::boolean, true) AND f.assignee_id IS NOT NULL THEN
          PERFORM public.notify('data_gap_opened', 'data_gap_finding', existing.id, ARRAY[f.assignee_id],
            f.title_en, f.domain || ' / ' || f.rule_type || ' / ' || coalesce(f.field_code, ''),
            '/settings/data/data-gaps?finding=' || existing.id::text);
        END IF;
        opened := opened + 1;
      ELSIF existing.status = 'resolved' THEN
        UPDATE public.data_gap_findings SET status = 'open', resolved_at = NULL, resolved_by = NULL,
               resolution = NULL, sla_breached_at = NULL, last_seen_at = now(), detail = f.detail,
               assignee_id = coalesce(assignee_id, f.assignee_id), deep_link = f.deep_link,
               due_at = now() + make_interval(hours => f.sla_hours), last_scan_id = scan_id,
               version = version + 1, updated_at = now()
         WHERE id = existing.id;
        INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, before, after)
        VALUES (existing.id, 'reopened', coalesce(p_requested_by, public.system_user_id()), 'gap returned in ' || p_trigger || ' scan',
                jsonb_build_object('status', 'resolved'), jsonb_build_object('status', 'open'));
        PERFORM public.data_gap_audit('data_gap_reopened', 'data_gap_finding', existing.id::text,
          jsonb_build_object('status', 'resolved'), jsonb_build_object('status', 'open'),
          'gap returned in ' || p_trigger || ' scan', f.site_id, f.region_id);
        reopened := reopened + 1;
      ELSE
        UPDATE public.data_gap_findings SET last_seen_at = now(), detail = f.detail,
               assignee_id = coalesce(assignee_id, f.assignee_id), deep_link = f.deep_link,
               severity = f.severity, last_scan_id = scan_id, updated_at = now()
         WHERE id = existing.id;
      END IF;
    END;
  END LOOP;

  -- Auto-resolve only inside the scanned scope: an event scan of one
  -- entity never resolves the rest of the domain.
  FOR f IN SELECT x.* FROM public.data_gap_findings x
            JOIN public.data_gap_rules r ON r.id = x.rule_id AND r.enabled
           WHERE x.domain = ANY (domains) AND x.status IN ('open','acknowledged','snoozed')
             AND (entity_scope IS NULL OR x.entity_id = entity_scope)
             AND NOT EXISTS (SELECT 1 FROM dg_seen s WHERE s.dedup_key = x.dedup_key)
           ORDER BY x.id FOR UPDATE OF x SKIP LOCKED LOOP
    UPDATE public.data_gap_findings SET status = 'resolved', resolved_at = now(),
           resolved_by = coalesce(p_requested_by, public.system_user_id()),
           resolution = 'auto: gap no longer present in ' || p_trigger || ' scan',
           snoozed_until = NULL, last_scan_id = scan_id, version = version + 1, updated_at = now()
     WHERE id = f.id;
    INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, before, after)
    VALUES (f.id, 'resolved', coalesce(p_requested_by, public.system_user_id()),
            'auto: gap no longer present in ' || p_trigger || ' scan',
            jsonb_build_object('status', f.status), jsonb_build_object('status', 'resolved'));
    PERFORM public.data_gap_audit('data_gap_resolved', 'data_gap_finding', f.id::text,
      jsonb_build_object('status', f.status), jsonb_build_object('status', 'resolved'),
      'auto: gap no longer present in ' || p_trigger || ' scan', f.site_id, f.region_id);
    PERFORM public.queue_enqueue('automation', 'data_gaps.finding_resolved',
      jsonb_build_object('subject_id', f.id::text, 'finding_id', f.id::text, 'domain', f.domain,
                         'entity_type', f.entity_type, 'entity_id', f.entity_id),
      'data-gap-resolved:' || f.id::text || ':' || now()::text, f.assignee_id, 5, 'data_gaps');
    resolved := resolved + 1;
  END LOOP;
  DROP TABLE dg_seen;
  counts := jsonb_build_object('seen', seen, 'opened', opened, 'reopened', reopened, 'resolved', resolved,
                               'domains', to_jsonb(domains));
  UPDATE public.data_gap_scans SET status = 'done', counts = counts, finished_at = now() WHERE id = scan_id;
  PERFORM public.data_gap_audit('data_gap_scan', 'data_gap_scan', scan_id::text, NULL, counts, p_trigger || ' scan');
  RETURN jsonb_build_object('status', 'done', 'scan_id', scan_id) || counts;
END $$;

-- 14. Asynchronous scans on the one outbox: a request is a queued scan row
--     plus a data_gaps.scan_requested event; the consumer claims events
--     with SKIP LOCKED and a lease, runs the scoped scan and settles the
--     outbox row (done / retry with backoff / dead). The automation drain
--     reaches the same consumer through the dispatch patch below, so no
--     parallel queue exists.
CREATE OR REPLACE FUNCTION public.data_gap_scan_request(p_trigger text, p_scope jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.data_gaps_cfg(); scan_id uuid; ev uuid; occ text := nullif(p_scope ->> 'occurrence', '');
BEGIN
  IF p_trigger NOT IN ('scheduled','event','manual','rescan') THEN
    RAISE EXCEPTION 'data_gap_scan_request: unknown trigger %', p_trigger USING ERRCODE = 'raise_exception';
  END IF;
  IF p_trigger IN ('manual','rescan') THEN PERFORM public.calc_require_reason(p_reason); END IF;
  IF occ IS NOT NULL THEN
    SELECT nullif(subject ->> 'scan_id', '')::uuid INTO scan_id FROM public.automation_event_outbox
     WHERE dedupe_key = 'automation:data_gaps.scan_requested:' || occ;
    IF scan_id IS NOT NULL THEN
      RETURN jsonb_build_object('scan_id', scan_id, 'status', 'queued', 'duplicate', true);
    END IF;
  END IF;
  INSERT INTO public.data_gap_scans (trigger_kind, status, scope, requested_by)
  VALUES (p_trigger, 'queued', coalesce(p_scope, '{}'::jsonb), public.app_actor())
  RETURNING id INTO scan_id;
  ev := public.queue_enqueue('automation', 'data_gaps.scan_requested',
    jsonb_build_object('subject_id', scan_id::text, 'scan_id', scan_id::text, 'trigger', p_trigger,
                       'scope', coalesce(p_scope, '{}'::jsonb)),
    coalesce(occ, 'data-gap-scan:' || scan_id::text), NULL, 5, 'data_gaps');
  PERFORM public.data_gap_audit('data_gap_scan_requested', 'data_gap_scan', scan_id::text, NULL,
    jsonb_build_object('trigger', p_trigger, 'scope', coalesce(p_scope, '{}'::jsonb)),
    coalesce(nullif(btrim(p_reason), ''), p_trigger || ' scan request'));
  RETURN jsonb_build_object('scan_id', scan_id, 'status', 'queued', 'event_id', ev,
                            'engine_enabled', coalesce((cfg ->> 'enabled')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_consume_events(p_limit integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record; done_n int := 0; retry_n int := 0; dead_n int := 0; res jsonb; lim int;
BEGIN
  lim := coalesce(p_limit, 50);
  IF lim < 1 THEN RAISE EXCEPTION 'data_gap_consume_events: limit is at least 1' USING ERRCODE = 'raise_exception'; END IF;
  FOR o IN SELECT * FROM public.automation_event_outbox x
            WHERE x.channel = 'automation' AND x.event = 'data_gaps.scan_requested'
              AND ((x.status = 'pending' AND x.available_at <= now())
                OR (x.status = 'processing' AND x.locked_until < now()))
            ORDER BY x.created_at, x.id LIMIT lim FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.automation_event_outbox SET status = 'processing',
           locked_until = now() + interval '15 minutes', updated_at = now() WHERE id = o.id;
    BEGIN
      res := public.data_gap_scan_run(coalesce(o.subject ->> 'trigger', 'event'),
               coalesce(o.subject -> 'scope', '{}'::jsonb), NULL, nullif(o.subject ->> 'scan_id', '')::uuid);
      UPDATE public.automation_event_outbox SET status = 'done', attempts = attempts + 1,
             result = res, last_error = NULL, locked_until = NULL, processed_at = now(), updated_at = now()
       WHERE id = o.id;
      done_n := done_n + 1;
    EXCEPTION WHEN OTHERS THEN
      IF o.attempts + 1 >= coalesce(o.max_attempts, 5) THEN
        UPDATE public.automation_event_outbox SET status = 'dead', attempts = attempts + 1,
               last_error = left(SQLERRM, 500), locked_until = NULL, processed_at = now(), updated_at = now()
         WHERE id = o.id;
        UPDATE public.data_gap_scans SET status = 'failed', error = left(SQLERRM, 500), finished_at = now()
         WHERE id = nullif(o.subject ->> 'scan_id', '')::uuid;
        dead_n := dead_n + 1;
      ELSE
        UPDATE public.automation_event_outbox SET status = 'pending', attempts = attempts + 1,
               last_error = left(SQLERRM, 500),
               available_at = now() + make_interval(secs => public.queue_backoff_seconds(o.attempts, 900, o.dedupe_key)),
               locked_until = NULL, updated_at = now()
         WHERE id = o.id;
        retry_n := retry_n + 1;
      END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('done', done_n, 'retry', retry_n, 'dead', dead_n);
END $$;

-- The automation drain dispatch learns the one event (patched in place at
-- an anchor, idempotent): a drained scan request runs the same consumer
-- path and answers flows=1 so it is never marked no_listener.
DO $$
DECLARE def text; ins text;
BEGIN
  IF to_regprocedure('public.automation_emit_dispatch(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('public.automation_emit_dispatch(text,text,jsonb,text)'::regprocedure);
  IF position('data_gaps.scan_requested' IN def) = 0 THEN
    ins := $ins$IF ev = 'data_gaps.scan_requested' THEN
    RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', ev, 'flows', 1, 'fired', 1,
      'actions', 1, 'errors', '[]'::jsonb,
      'scan', public.data_gap_scan_run(coalesce(subj ->> 'trigger', 'event'),
                coalesce(subj -> 'scope', '{}'::jsonb), NULL, nullif(subj ->> 'scan_id', '')::uuid));
  END IF;
  $ins$;
    IF position('v_period_key :=' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: the period key anchor was not found';
    END IF;
    EXECUTE replace(def, 'v_period_key :=', ins || 'v_period_key :=');
  END IF;
END $$;

-- 15. Scheduled scans + the hourly tick the job loop calls: expiry/SLA
--     sweep and the event consumer every tick; a full scheduled scan when
--     the configured interval has passed since the last scheduled scan.
CREATE OR REPLACE FUNCTION public.data_gap_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.data_gaps_cfg(); last_at timestamptz; req jsonb := NULL;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('status', 'off');
  END IF;
  IF coalesce((cfg ->> 'scheduled_scans')::boolean, true) THEN
    SELECT max(queued_at) INTO last_at FROM public.data_gap_scans WHERE trigger_kind = 'scheduled';
    IF last_at IS NULL OR last_at < now() - make_interval(hours => coalesce((cfg ->> 'scan_interval_hours')::int, 24)) THEN
      req := public.data_gap_scan_request('scheduled', '{}'::jsonb);
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'scheduled', req,
    'expiry', public.data_gap_expiry_sweep(), 'events', public.data_gap_consume_events());
END $$;

-- 16. Event scans: a change in any of the ten domains enqueues one scoped
--     scan event (coalesced per entity per minute by the dedupe key).
--     The trigger never blocks the write: a disabled engine or a missing
--     queue answers silently, and the scheduled scan is the backstop.
CREATE OR REPLACE FUNCTION public.data_gap_event_enqueue() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; dom text := TG_ARGV[0]; eid text; bucket text;
BEGIN
  cfg := public.data_gaps_cfg();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'event_scans')::boolean, true)
     OR NOT (cfg -> 'domains' @> to_jsonb(dom)) THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  eid := CASE WHEN dom = 'site_gate_state'
              THEN coalesce(NEW.site_id, OLD.site_id)::text || ':' || coalesce(NEW.gate_code, OLD.gate_code)
              WHEN dom = 'register_links'
              THEN coalesce(NEW.register_key, OLD.register_key) || ':' || coalesce(NEW.field_code, OLD.field_code)
              ELSE coalesce(NEW.id, OLD.id)::text END;
  bucket := to_char(now(), 'YYYYMMDDHH24MI');
  PERFORM public.data_gap_scan_request('event',
    jsonb_build_object('domains', jsonb_build_array(dom), 'entity_id',
      CASE WHEN dom IN ('register_links','approvals','assignments') THEN NULL ELSE eid END,
      'event_entity', eid, 'bucket', bucket, 'occurrence', dom || ':' || eid || ':' || bucket));
  RETURN coalesce(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RETURN coalesce(NEW, OLD);
END $$;
DO $$
DECLARE d record;
BEGIN
  FOR d IN SELECT * FROM (VALUES
    ('sites','sites'), ('task_instances','task_instances'), ('register_records','register_records'),
    ('register_links','register_links'), ('document_slots','document_slots'),
    ('document_files','document_files'), ('site_gate_state','site_gate_state'),
    ('workflow_steps','approvals'), ('users','users'), ('user_role_assignments','assignments')
  ) AS v(tbl, dom) LOOP
    IF to_regclass('public.' || d.tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_data_gap_event ON public.%I', d.tbl);
      EXECUTE format('CREATE TRIGGER trg_data_gap_event AFTER INSERT OR UPDATE OR DELETE ON public.%I '
                     'FOR EACH ROW EXECUTE FUNCTION public.data_gap_event_enqueue(%L)', d.tbl, d.dom);
    END IF;
  END LOOP;
END $$;

-- 17. API doors. Reading findings needs data_gaps view (region-scoped),
--     a settings viewer, or being the assignee; lifecycle actions need
--     data_gaps edit, settings edit, or being the assignee. Rules and
--     settings are settings-admin doors with If-Match, reason and audit.
CREATE OR REPLACE FUNCTION public.data_gap_can_view() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND (
    public.app_has_permission(public.app_actor(), 'data_gaps', 'view')
    OR public.app_actor_is_admin('settings', 'view'))
$$;
CREATE OR REPLACE FUNCTION public.data_gap_finding_json(f public.data_gap_findings) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(f) || jsonb_build_object(
    'assignee', coalesce(public.wfe_user_ref(f.assignee_id), 'null'::jsonb),
    'rule_code', (SELECT r.code FROM public.data_gap_rules r WHERE r.id = f.rule_id),
    'rule_title_en', (SELECT r.title_en FROM public.data_gap_rules r WHERE r.id = f.rule_id),
    'rule_title_ar', (SELECT r.title_ar FROM public.data_gap_rules r WHERE r.id = f.rule_id))
$$;

CREATE OR REPLACE FUNCTION public.data_gap_findings_list(p_filters jsonb, p_cursor_created timestamptz,
  p_cursor_id uuid, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; lim int; rows jsonb; total bigint;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  lim := coalesce(p_limit, 50);
  IF lim < 1 THEN PERFORM public.wfe_err1('/limit', 'invalid', 'limit is a whole number of at least 1, with no upper cap.'); END IF;
  regs := CASE WHEN public.app_actor_is_admin('settings', 'view') THEN NULL
               ELSE public.wf_actor_regions('data_gaps', 'view') END;
  SELECT count(*) INTO total FROM public.data_gap_findings f
   WHERE (public.data_gap_can_view() OR f.assignee_id = actor)
     AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)
     AND (nullif(p_filters ->> 'status', '') IS NULL OR f.status = p_filters ->> 'status')
     AND (nullif(p_filters ->> 'domain', '') IS NULL OR f.domain = p_filters ->> 'domain')
     AND (nullif(p_filters ->> 'rule_type', '') IS NULL OR f.rule_type = p_filters ->> 'rule_type')
     AND (nullif(p_filters ->> 'severity', '') IS NULL OR f.severity = p_filters ->> 'severity')
     AND (nullif(p_filters ->> 'assignee_id', '') IS NULL OR f.assignee_id = (p_filters ->> 'assignee_id')::uuid)
     AND (nullif(p_filters ->> 'entity_type', '') IS NULL OR f.entity_type = p_filters ->> 'entity_type')
     AND (nullif(p_filters ->> 'entity_id', '') IS NULL OR f.entity_id = p_filters ->> 'entity_id')
     AND (nullif(p_filters ->> 'q', '') IS NULL OR f.dedup_key ILIKE '%' || (p_filters ->> 'q') || '%'
          OR f.entity_id ILIKE '%' || (p_filters ->> 'q') || '%');
  SELECT coalesce(jsonb_agg(public.data_gap_finding_json(x) ORDER BY x.created_at DESC, x.id DESC), '[]'::jsonb)
    INTO rows FROM (
    SELECT f.* FROM public.data_gap_findings f
     WHERE (public.data_gap_can_view() OR f.assignee_id = actor)
       AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)
       AND (nullif(p_filters ->> 'status', '') IS NULL OR f.status = p_filters ->> 'status')
       AND (nullif(p_filters ->> 'domain', '') IS NULL OR f.domain = p_filters ->> 'domain')
       AND (nullif(p_filters ->> 'rule_type', '') IS NULL OR f.rule_type = p_filters ->> 'rule_type')
       AND (nullif(p_filters ->> 'severity', '') IS NULL OR f.severity = p_filters ->> 'severity')
       AND (nullif(p_filters ->> 'assignee_id', '') IS NULL OR f.assignee_id = (p_filters ->> 'assignee_id')::uuid)
       AND (nullif(p_filters ->> 'entity_type', '') IS NULL OR f.entity_type = p_filters ->> 'entity_type')
       AND (nullif(p_filters ->> 'entity_id', '') IS NULL OR f.entity_id = p_filters ->> 'entity_id')
       AND (nullif(p_filters ->> 'q', '') IS NULL OR f.dedup_key ILIKE '%' || (p_filters ->> 'q') || '%'
            OR f.entity_id ILIKE '%' || (p_filters ->> 'q') || '%')
       AND (p_cursor_created IS NULL OR (f.created_at, f.id) < (p_cursor_created, p_cursor_id))
     ORDER BY f.created_at DESC, f.id DESC LIMIT lim + 1) x;
  RETURN jsonb_build_object('items', rows, 'total', total, 'limit', lim,
    'has_more', jsonb_array_length(rows) > lim);
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_finding_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.data_gap_findings%ROWTYPE; actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.data_gap_findings WHERE id = p_id;
  regs := CASE WHEN public.app_actor_is_admin('settings', 'view') THEN NULL
               ELSE public.wf_actor_regions('data_gaps', 'view') END;
  IF f.id IS NULL OR NOT ((public.data_gap_can_view()
        AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs))) OR f.assignee_id = actor) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN public.data_gap_finding_json(f) || jsonb_build_object('events',
    coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.at, e.id)
                FROM public.data_gap_finding_events e WHERE e.finding_id = f.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_finding_act(p_id uuid, p_action text, p_body jsonb,
  p_reason text, p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.data_gap_findings%ROWTYPE; actor uuid := public.app_actor();
        cfg jsonb := public.data_gaps_cfg(); until_at timestamptz; before jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.data_gap_findings WHERE id = p_id FOR UPDATE;
  IF f.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT (f.assignee_id = actor
          OR public.app_actor_is_admin('settings', 'edit')
          OR (public.app_has_permission(actor, 'data_gaps', 'edit')
              AND (public.wf_actor_regions('data_gaps', 'edit') IS NULL
                   OR f.region_id IS NULL
                   OR f.region_id = ANY (public.wf_actor_regions('data_gaps', 'edit'))))) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_version IS NOT NULL AND p_version <> f.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('status', f.status, 'assignee_id', f.assignee_id, 'version', f.version);
  IF p_action = 'acknowledge' THEN
    IF f.status NOT IN ('open','snoozed') THEN PERFORM public.wf_err('invalid_transition'); END IF;
    UPDATE public.data_gap_findings SET status = 'acknowledged', acknowledged_at = now(),
           acknowledged_by = actor, snoozed_until = NULL, version = version + 1, updated_at = now() WHERE id = f.id;
  ELSIF p_action = 'snooze' THEN
    IF f.status NOT IN ('open','acknowledged') THEN PERFORM public.wf_err('invalid_transition'); END IF;
    until_at := nullif(p_body ->> 'until', '')::timestamptz;
    IF until_at IS NULL OR until_at <= now()
       OR until_at > now() + make_interval(days => coalesce((cfg ->> 'snooze_max_days')::int, 30)) THEN
      PERFORM public.wfe_err1('/until', 'invalid', 'until is in the future within the snooze ceiling of the settings.');
    END IF;
    UPDATE public.data_gap_findings SET status = 'snoozed', snoozed_until = until_at,
           version = version + 1, updated_at = now() WHERE id = f.id;
  ELSIF p_action = 'waive' THEN
    IF f.status IN ('resolved','waived') THEN PERFORM public.wf_err('invalid_transition'); END IF;
    until_at := nullif(p_body ->> 'until', '')::timestamptz;
    IF until_at IS NULL OR until_at <= now()
       OR until_at > now() + make_interval(days => coalesce((cfg ->> 'waiver_max_days')::int, 90)) THEN
      PERFORM public.wfe_err1('/until', 'invalid', 'until is in the future within the waiver ceiling of the settings.');
    END IF;
    UPDATE public.data_gap_findings SET status = 'waived', waived_until = until_at,
           waiver_reason = btrim(p_reason), snoozed_until = NULL, version = version + 1, updated_at = now() WHERE id = f.id;
  ELSIF p_action = 'resolve' THEN
    IF f.status = 'resolved' THEN PERFORM public.wf_err('invalid_transition'); END IF;
    UPDATE public.data_gap_findings SET status = 'resolved', resolved_at = now(), resolved_by = actor,
           resolution = btrim(p_reason), snoozed_until = NULL, waived_until = NULL,
           version = version + 1, updated_at = now() WHERE id = f.id;
  ELSIF p_action = 'reopen' THEN
    IF f.status NOT IN ('resolved','waived','snoozed') THEN PERFORM public.wf_err('invalid_transition'); END IF;
    UPDATE public.data_gap_findings SET status = 'open', resolved_at = NULL, resolved_by = NULL,
           resolution = NULL, snoozed_until = NULL, waived_until = NULL, sla_breached_at = NULL,
           due_at = now() + make_interval(hours => coalesce((SELECT sla_hours FROM public.data_gap_rules WHERE id = f.rule_id),
                                                             (cfg ->> 'default_sla_hours')::int, 72)),
           version = version + 1, updated_at = now() WHERE id = f.id;
  ELSIF p_action = 'assign' THEN
    IF f.status IN ('resolved','waived') THEN PERFORM public.wf_err('invalid_transition'); END IF;
    IF nullif(p_body ->> 'assignee_id', '') IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (p_body ->> 'assignee_id')::uuid AND u.deleted_at IS NULL AND u.status = 'active') THEN
      PERFORM public.wfe_err1('/assignee_id', 'invalid', 'assignee_id is an existing user.');
    END IF;
    UPDATE public.data_gap_findings SET assignee_id = (p_body ->> 'assignee_id')::uuid,
           version = version + 1, updated_at = now() WHERE id = f.id;
    IF coalesce((cfg ->> 'notify_assignee')::boolean, true) THEN
      PERFORM public.notify('data_gap_assigned', 'data_gap_finding', f.id,
        ARRAY[(p_body ->> 'assignee_id')::uuid], 'Data gap assigned to you',
        f.domain || ' / ' || f.rule_type, '/settings/data/data-gaps?finding=' || f.id::text);
    END IF;
  ELSE
    PERFORM public.wfe_err1('/action', 'invalid', 'action is acknowledge, snooze, waive, resolve, reopen or assign.');
  END IF;
  SELECT * INTO f FROM public.data_gap_findings WHERE id = p_id;
  INSERT INTO public.data_gap_finding_events (finding_id, action, actor_id, reason, before, after)
  VALUES (f.id, p_action, actor, btrim(p_reason), before,
          jsonb_build_object('status', f.status, 'assignee_id', f.assignee_id, 'version', f.version));
  PERFORM public.data_gap_audit('data_gap_' || p_action, 'data_gap_finding', f.id::text, before,
    jsonb_build_object('status', f.status, 'assignee_id', f.assignee_id, 'version', f.version),
    btrim(p_reason), f.site_id, f.region_id);
  PERFORM public.queue_enqueue('automation', 'data_gaps.finding_' || p_action,
    jsonb_build_object('subject_id', f.id::text, 'finding_id', f.id::text, 'domain', f.domain,
                       'entity_type', f.entity_type, 'entity_id', f.entity_id, 'status', f.status),
    'data-gap-act:' || f.id::text || ':' || f.version::text, f.assignee_id, 5, 'data_gaps');
  RETURN public.data_gap_finding_json(f);
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_rules_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.data_gap_can_view() THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.domain, r.code) FROM public.data_gap_rules r), '[]'::jsonb),
    'domains', to_jsonb(public.data_gaps_domains()),
    'rule_types', to_jsonb(public.data_gaps_rule_types()),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_data_gap_rule(p_id uuid, p_body jsonb, p_reason text,
  p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.data_gap_rules%ROWTYPE; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'domain', '') <> ALL (public.data_gaps_domains())
     OR coalesce(p_body ->> 'rule_type', '') <> ALL (public.data_gaps_rule_types())
     OR coalesce(p_body ->> 'code', '') !~ '^[a-z][a-z0-9_-]{1,79}$'
     OR char_length(btrim(coalesce(p_body ->> 'title_en', ''))) NOT BETWEEN 2 AND 200
     OR coalesce(p_body ->> 'severity', 'medium') NOT IN ('low','medium','high','critical')
     OR coalesce(nullif(p_body ->> 'sla_hours', '')::int, 72) < 1 THEN
    PERFORM public.wfe_err1('/', 'invalid', 'code, domain, rule_type, title_en, severity and sla_hours are required and valid.');
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.data_gap_rules (code, domain, rule_type, field_code, title_en, title_ar, severity,
      sla_hours, params, enabled, created_by, updated_by)
    VALUES (p_body ->> 'code', p_body ->> 'domain', p_body ->> 'rule_type', nullif(p_body ->> 'field_code', ''),
      btrim(p_body ->> 'title_en'), nullif(btrim(coalesce(p_body ->> 'title_ar', '')), ''),
      coalesce(p_body ->> 'severity', 'medium'), coalesce(nullif(p_body ->> 'sla_hours', '')::int, 72),
      coalesce(p_body -> 'params', '{}'::jsonb), coalesce((p_body ->> 'enabled')::boolean, true),
      public.app_actor(), public.app_actor())
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.data_gap_rules WHERE id = p_id FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'no_data_found'; END IF;
    IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := to_jsonb(r);
    UPDATE public.data_gap_rules SET code = p_body ->> 'code', domain = p_body ->> 'domain',
      rule_type = p_body ->> 'rule_type', field_code = nullif(p_body ->> 'field_code', ''),
      title_en = btrim(p_body ->> 'title_en'), title_ar = nullif(btrim(coalesce(p_body ->> 'title_ar', '')), ''),
      severity = coalesce(p_body ->> 'severity', 'medium'),
      sla_hours = coalesce(nullif(p_body ->> 'sla_hours', '')::int, 72),
      params = coalesce(p_body -> 'params', '{}'::jsonb),
      enabled = coalesce((p_body ->> 'enabled')::boolean, true),
      version = version + 1, updated_by = public.app_actor(), updated_at = now()
     WHERE id = p_id RETURNING * INTO r;
  END IF;
  PERFORM public.data_gap_audit('data_gap_rule_save', 'data_gap_rule', r.id::text, before, to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_scans_list(p_cursor_queued timestamptz, p_cursor_id uuid, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := coalesce(p_limit, 50); rows jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.data_gap_can_view() THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF lim < 1 THEN PERFORM public.wfe_err1('/limit', 'invalid', 'limit is a whole number of at least 1, with no upper cap.'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.queued_at DESC, x.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT s.* FROM public.data_gap_scans s
     WHERE p_cursor_queued IS NULL OR (s.queued_at, s.id) < (p_cursor_queued, p_cursor_id)
     ORDER BY s.queued_at DESC, s.id DESC LIMIT lim + 1) x;
  RETURN jsonb_build_object('items', rows, 'limit', lim, 'has_more', jsonb_array_length(rows) > lim);
END $$;

CREATE OR REPLACE FUNCTION public.data_gap_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := CASE WHEN public.app_actor_is_admin('settings', 'view') THEN NULL
               ELSE public.wf_actor_regions('data_gaps', 'view') END;
  RETURN jsonb_build_object(
    'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (
      SELECT f.status, count(*) AS n FROM public.data_gap_findings f
       WHERE (public.data_gap_can_view() OR f.assignee_id = actor)
         AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)
       GROUP BY f.status) s), '{}'::jsonb),
    'by_domain', coalesce((SELECT jsonb_object_agg(domain, n) FROM (
      SELECT f.domain, count(*) AS n FROM public.data_gap_findings f
       WHERE f.status IN ('open','acknowledged','snoozed')
         AND (public.data_gap_can_view() OR f.assignee_id = actor)
         AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)
       GROUP BY f.domain) s), '{}'::jsonb),
    'by_severity', coalesce((SELECT jsonb_object_agg(severity, n) FROM (
      SELECT f.severity, count(*) AS n FROM public.data_gap_findings f
       WHERE f.status IN ('open','acknowledged','snoozed')
         AND (public.data_gap_can_view() OR f.assignee_id = actor)
         AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)
       GROUP BY f.severity) s), '{}'::jsonb),
    'sla_breached', (SELECT count(*) FROM public.data_gap_findings f
       WHERE f.sla_breached_at IS NOT NULL AND f.status IN ('open','acknowledged')
         AND (public.data_gap_can_view() OR f.assignee_id = actor)
         AND (regs IS NULL OR f.region_id IS NULL OR f.region_id = ANY (regs) OR f.assignee_id = actor)),
    'mine_open', (SELECT count(*) FROM public.data_gap_findings f
       WHERE f.assignee_id = actor AND f.status IN ('open','acknowledged','snoozed')),
    'last_scan', coalesce((SELECT to_jsonb(s) FROM public.data_gap_scans s ORDER BY s.queued_at DESC, s.id DESC LIMIT 1), 'null'::jsonb),
    'engine', public.data_gaps_cfg());
END $$;

-- Streaming export batch: keyset pages with no cap on the total; the API
-- streams batch after batch until has_more is false.
CREATE OR REPLACE FUNCTION public.data_gap_export_batch(p_filters jsonb, p_cursor_created timestamptz,
  p_cursor_id uuid, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_has_permission(public.app_actor(), 'data_gaps', 'export')
          OR public.app_actor_is_admin('settings', 'view')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.data_gap_findings_list(p_filters, p_cursor_created, p_cursor_id, p_limit);
END $$;

-- 18. Function rights: doors for the app role, internals definer-only.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'data_gaps_domains()', 'data_gaps_rule_types()', 'data_gaps_normalize(jsonb,boolean)',
    'data_gaps_cfg()', 'data_gap_audit(text,text,text,jsonb,jsonb,text,uuid,integer)',
    'data_gap_seed_rules()', 'data_gap_candidates(text,text)', 'data_gap_expiry_sweep()',
    'data_gap_scan_run(text,jsonb,uuid,uuid)', 'data_gap_event_enqueue()',
    'data_gap_can_view()', 'data_gap_finding_json(public.data_gap_findings)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'data_gaps_state()', 'admin_set_data_gaps(jsonb,text,integer)',
    'data_gap_scan_request(text,jsonb,text)', 'data_gap_consume_events(integer)', 'data_gap_tick()',
    'data_gap_findings_list(jsonb,timestamptz,uuid,integer)', 'data_gap_finding_get(uuid)',
    'data_gap_finding_act(uuid,text,jsonb,text,integer)', 'data_gap_rules_list()',
    'admin_save_data_gap_rule(uuid,jsonb,text,integer)',
    'data_gap_scans_list(timestamptz,uuid,integer)', 'data_gap_summary()',
    'data_gap_export_batch(jsonb,timestamptz,uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
  END LOOP;
  -- Callee rights the definer doors use, narrow and explicit.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.notify(text,text,uuid,uuid[],text,text,text) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.queue_backoff_seconds(integer,integer,text) TO sham_definer;
  END IF;
END $$;
