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
-- text is extended at anchors), so kinds added by other migrations stay. No table, no reset-plan change, no grant of any kind (the definer rights it uses already exist, see the end of the file).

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
