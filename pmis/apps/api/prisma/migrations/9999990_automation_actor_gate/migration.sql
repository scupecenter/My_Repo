-- 9999990_automation_actor_gate (batch 1A: ARC-09/AUTO-02/AUTO-05/AUTO-19;
-- #4521 carrier). Mirror: db/sql/9999990_automation_actor_gate.sql
-- (byte-identical). Sorts after 999998 (tower gate) and before 9999991.
-- Bodies below are the latest main bodies (4297 + 9971 alias repair +
-- 99965 audit guard +
-- 99977 cross-register/entry_holders + 999998 tower gate + 99977
-- trigger_errs) with only the batch-1A changes, re-asserted whole:
-- no pg_get_functiondef patching, owner sham_definer, never pmis_definer.
--
-- AUTO-02: automation_audit_write is the one audit door for async flows:
-- a signed-in actor writes through log_audit_write (unchanged); a signed
-- job with no user inserts the audit_log row directly with actor_id NULL
-- (the 999999 register_effect pattern; the fill trigger stamps
-- via/job_name). Neither actor nor job is refused.
-- AUTO-05: dotted event names validate; dispatch normalises both the
-- emitted and the stored name (gate_decided = pmo.gate_decided);
-- record_event accepts approved/voided/submitted/returned.
-- AUTO-19: engines kill switch / dry-run gate business automation:
-- automation_tower_flows_gate() refuses while engines.kill_switch is on
-- (events stay pending in the drain), automation_flow_fire records a
-- would-do row in automation_dry_runs under engines.dry_run and writes
-- nothing else. User writes are never blocked.

SELECT set_config('app.region_ids', '*', true);

-- Kill/dry switches: settings keys engines.kill_switch / engines.dry_run
-- (boolean or {enabled:bool}). Created only when absent so a canonical
-- definition from another carrier is never clobbered.
DO $$ BEGIN
  IF to_regprocedure('public.engines_kill_switch_on()') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.engines_kill_switch_on() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $b$
        SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value) = 'boolean' THEN (value)::boolean
                                     ELSE coalesce((value ->> 'enabled')::boolean, false) END
                           FROM public.settings WHERE key = 'engines.kill_switch'), false)
      $b$ $fn$;
  END IF;
  IF to_regprocedure('public.engines_dry_run_on()') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.engines_dry_run_on() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $b$
        SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value) = 'boolean' THEN (value)::boolean
                                     ELSE coalesce((value ->> 'enabled')::boolean, false) END
                           FROM public.settings WHERE key = 'engines.dry_run'), false)
      $b$ $fn$;
  END IF;
END $$;

-- automation_dry_runs already exists (99958: rule_id/rule_code/trigger/
-- actions/report); the would-do rows below add their dedupe identity as
-- columns on that one table, never a parallel store.
CREATE TABLE IF NOT EXISTS public.automation_dry_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text,
  kind text,
  subject jsonb NOT NULL DEFAULT '{}'::jsonb,
  trigger jsonb NOT NULL DEFAULT '{}'::jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.automation_dry_runs
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS kind text,
  ADD COLUMN IF NOT EXISTS subject jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS automation_dry_runs_dedupe_key
  ON public.automation_dry_runs (dedupe_key);
ALTER TABLE public.automation_dry_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_dry_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='automation_dry_runs' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.automation_dry_runs
      FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner
      USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.automation_dry_runs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.automation_audit_write(
  p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write(p_action, p_entity_type, p_entity_id,
      p_before, p_after, p_reason);
  ELSIF coalesce(public.app_ctx_get('job_name'), '') <> '' THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason)
    VALUES (p_action, p_entity_type, p_entity_id, p_before, p_after, p_reason);
  ELSE
    RAISE EXCEPTION 'automation audit: a signed-in actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Tower gate (999998 body) + engines kill switch.
CREATE OR REPLACE FUNCTION public.automation_tower_flows_gate() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.engines_kill_switch_on() THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'engines_kill_switch');
  END IF;
  BEGIN
    cfg := public.automation_tower_cfg();
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'tower_settings_unreadable');
  END;
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'tower_master_disabled');
  END IF;
  IF coalesce((cfg -> 'engines' -> 'automation_flows' ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'automation_flows_disabled');
  END IF;
  RETURN jsonb_build_object('allowed', true, 'suppressed', false,
    'engine', 'automation_flows', 'decision', 'accepted', 'reason', NULL,
    'dry_run', public.engines_dry_run_on());
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_trigger_errs(p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; keys text[]; v jsonb;
BEGIN
  IF p_trigger IS NULL OR jsonb_typeof(p_trigger) <> 'object' THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'trigger is an object.'));
  END IF;
  k := p_trigger ->> 'kind';
  IF k = 'state_changed' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'to']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'state_changed takes kind, register_key (optional: absent is every register) and to.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
    IF jsonb_typeof(p_trigger -> 'to') <> 'array' OR jsonb_array_length(p_trigger -> 'to') NOT BETWEEN 1 AND 4 THEN
      errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to is 1 to 4 states.');
    ELSE
      FOR v IN SELECT e FROM jsonb_array_elements(p_trigger -> 'to') e LOOP
        IF jsonb_typeof(v) <> 'string' OR v #>> '{}' NOT IN ('submitted', 'in_review', 'approved', 'returned') THEN
          errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to is submitted, in_review, approved or returned.');
        END IF;
      END LOOP;
      IF (SELECT count(DISTINCT e) <> count(*) FROM jsonb_array_elements_text(p_trigger -> 'to') e) THEN
        errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to holds each state once.');
      END IF;
    END IF;
  ELSIF k = 'version_created' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'version_created takes kind and register_key (optional: absent is every register).'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
  ELSIF k = 'date_reached' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'date_field', 'days_before', 'days_after']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'date_reached takes kind, register_key, date_field, days_before and days_after.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key (a date field belongs to one register).');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_trigger ->> 'register_key' AND f.code = p_trigger ->> 'date_field' AND f.field_type = 'date') THEN
      errs := errs || jsonb_build_object('path', '/trigger/date_field', 'code', 'invalid', 'message', 'A date field of that register.');
    END IF;
    IF NOT (p_trigger ? 'days_before') AND NOT (p_trigger ? 'days_after') THEN
      errs := errs || jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'days_before or days_after is required.');
    END IF;
    IF (p_trigger ? 'days_before') AND (coalesce(p_trigger ->> 'days_before', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days_before')::int BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days_before', 'code', 'invalid', 'message', 'days_before is 0 to 365.');
    END IF;
    IF (p_trigger ? 'days_after') AND (coalesce(p_trigger ->> 'days_after', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days_after')::int BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days_after', 'code', 'invalid', 'message', 'days_after is 0 to 365.');
    END IF;
  ELSIF k = 'record_idle' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'state', 'days']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'record_idle takes kind, register_key (optional: absent is every register), state and days.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
    IF coalesce(p_trigger ->> 'state', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved') THEN
      errs := errs || jsonb_build_object('path', '/trigger/state', 'code', 'invalid', 'message', 'state is entry, in_review, in_approval or approved.');
    END IF;
    IF coalesce(p_trigger ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days')::int BETWEEN 1 AND 3650) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days', 'code', 'invalid', 'message', 'days is 1 to 3650.');
    END IF;
  ELSIF k = 'weekly_status_missing' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'weekly_status_missing takes no params.'); END IF;
  ELSIF k = 'pmo_event' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'event', 'project_id', 'portfolio_id']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'pmo_event takes kind, event, project_id and portfolio_id.'); END IF;
    IF coalesce(p_trigger ->> 'event', '') NOT IN ('gate_decided', 'demand_accepted', 'pmo.gate_decided', 'pmo.demand_accepted') THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'event is gate_decided or demand_accepted (dotted pmo.* accepted).');
    END IF;
    IF (p_trigger ? 'project_id') AND coalesce(p_trigger ->> 'project_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/project_id', 'code', 'invalid', 'message', 'A project id.');
    END IF;
    IF (p_trigger ? 'portfolio_id') AND coalesce(p_trigger ->> 'portfolio_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/portfolio_id', 'code', 'invalid', 'message', 'A portfolio id.');
    END IF;
  ELSIF k = 'engine_event' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'source', 'event']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'engine_event takes kind, source and event.'); END IF;
    IF coalesce(p_trigger ->> 'source', '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/source', 'code', 'invalid', 'message', 'A source engine code.');
    END IF;
    -- AUTO-05: dotted canonical names (task.changed) are valid.
    IF coalesce(p_trigger ->> 'event', '') !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'
       OR length(coalesce(p_trigger ->> 'event', '')) > 120 THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'An event code, dotted canonical form allowed.');
    END IF;
  ELSIF k = 'record_event' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'event', 'field']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'record_event takes kind, register_key (optional: absent is every register), event and field.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
    IF coalesce(p_trigger ->> 'event', '') NOT IN ('created', 'updated', 'field_changed', 'approved', 'voided', 'submitted', 'returned') THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'event is created, updated, field_changed, approved, voided, submitted or returned.');
    END IF;
    IF (p_trigger ->> 'event') = 'field_changed' AND (p_trigger ? 'register_key') AND NOT EXISTS (
      SELECT 1 FROM public.register_fields f WHERE f.register_key = p_trigger ->> 'register_key' AND f.code = p_trigger ->> 'field' AND f.is_active) THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'invalid', 'message', 'An active field of that register.');
    END IF;
    IF (p_trigger ->> 'event') = 'field_changed' AND NOT (p_trigger ? 'register_key') AND NOT EXISTS (
      SELECT 1 FROM public.register_fields f JOIN public.register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND f.code = p_trigger ->> 'field' AND f.is_active) THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'invalid', 'message', 'An active field code of some register.');
    END IF;
    IF (p_trigger ->> 'event') <> 'field_changed' AND (p_trigger ? 'field') THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'unknown_key', 'message', 'field is only for field_changed.');
    END IF;
  ELSIF k = 'settings_changed' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'setting_key', 'key_prefix']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'settings_changed takes kind, setting_key and key_prefix.'); END IF;
    IF (p_trigger ? 'setting_key') AND (p_trigger ? 'key_prefix') THEN
      errs := errs || jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'setting_key or key_prefix, not both.');
    END IF;
    IF (p_trigger ? 'setting_key') AND coalesce(p_trigger ->> 'setting_key', '') !~ '^[a-z][a-z0-9_.-]{1,120}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/setting_key', 'code', 'invalid', 'message', 'A setting key.');
    END IF;
    IF (p_trigger ? 'key_prefix') AND coalesce(p_trigger ->> 'key_prefix', '') !~ '^[a-z][a-z0-9_.-]{1,120}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/key_prefix', 'code', 'invalid', 'message', 'A setting key prefix.');
    END IF;
  ELSIF k = 'scheduled' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'every_hours']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'scheduled takes kind and every_hours.'); END IF;
    IF coalesce(p_trigger ->> 'every_hours', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'every_hours')::int BETWEEN 1 AND 720) THEN
      errs := errs || jsonb_build_object('path', '/trigger/every_hours', 'code', 'invalid', 'message', 'every_hours is 1 to 720.');
    END IF;
  ELSE
    errs := errs || jsonb_build_object('path', '/trigger/kind', 'code', 'invalid', 'message', 'Unknown automation trigger kind.');
  END IF;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_fire(p_rule uuid, p_period text, p_target text, p_subject jsonb DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; a jsonb; i int := 0; total integer := 0; n integer;
  rec public.register_records; region integer; lbl text; mod text; reg text; wk date;
  subj jsonb := coalesce(p_subject, '{}'::jsonb); new_id uuid; to_st text; u record; d record; did uuid;
  t_en text; t_ar text; b_en text; b_ar text; trg record; lt public.link_triggers; pend record; h record;
  rep text := '{{record}}'; rgp text := '{{region}}'; stp text := '{{state}}'; dap text := '{{days}}'; dup text := '{{due}}'; fip text := '{{field}}'; rnp text := '{{register}}'; wkp text := '{{week}}';
BEGIN
  -- 4297: only the daily automation job (job_name of the signed job context) or a System Admin; the app role cannot call this on its own; only the job named automation_flows counts (4297 review note: any other job name is refused).
  -- AUTO-19: kill switch stops business automation (no claim, no write);
  -- dry-run records the would-do and writes nothing else.
  IF public.engines_kill_switch_on() THEN RETURN 0; END IF;
  IF public.engines_dry_run_on() THEN
    INSERT INTO public.automation_dry_runs (dedupe_key, kind, subject, rule_id, trigger, actions, report)
    VALUES ('flow:' || p_rule::text || ':' || p_period || ':' || p_target,
            'automation_flow_fire',
            jsonb_build_object('rule_id', p_rule, 'period', p_period, 'target', p_target, 'subject', p_subject),
            p_rule, '{}'::jsonb, '[]'::jsonb,
            jsonb_build_object('rule_id', p_rule, 'period', p_period, 'target', p_target, 'subject', p_subject))
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN 0;
  END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_flow_fire' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.automation_flow_fires (rule_id, period_key, target) VALUES (p_rule, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  wk := public.cal_today() - extract(dow FROM public.cal_today())::int;
  IF r.trigger ->> 'kind' = 'weekly_status_missing' THEN
    region := p_target::int;
  ELSIF r.trigger ->> 'kind' IN ('pmo_event', 'engine_event', 'scheduled', 'settings_changed', 'record_event') THEN
    region := nullif(subj ->> 'region_id', '')::int;
    lbl := coalesce(subj ->> 'label', subj ->> 'project_id', subj ->> 'demand_id', p_target);
    mod := coalesce(subj ->> 'module_key', 'sites');
    reg := coalesce(subj ->> 'register_key', r.trigger ->> 'source', '');
    IF p_target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO rec FROM public.register_records x WHERE x.id = p_target::uuid;
      IF FOUND THEN
        region := coalesce(region, rec.region_id);
        lbl := coalesce(public.reg_label(rec.id), lbl);
        SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd WHERE dd.register_key = rec.register_key;
      END IF;
    END IF;
  ELSE
    SELECT * INTO rec FROM public.register_records x WHERE x.id = p_target::uuid;
    IF NOT FOUND THEN RETURN 0; END IF;
    region := rec.region_id;
    lbl := coalesce(public.reg_label(rec.id), rec.id::text);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    i := i + 1;
    BEGIN
      IF a ->> 'type' IN ('notify', 'escalate', 'email') THEN
        t_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        t_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        t_en := replace(replace(replace(replace(replace(replace(t_en, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        t_ar := replace(replace(replace(replace(replace(replace(t_ar, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_en := replace(replace(replace(replace(replace(replace(b_en, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_ar := replace(replace(replace(replace(replace(replace(b_ar, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        IF a ->> 'type' = 'email' THEN
          IF public.automation_orchestration_enabled('email') THEN
            FOR u IN SELECT * FROM public.automation_flow_recipients(a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
              PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
                '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN t_ar ELSE t_en END, 180), '[\r\n]+', ' ', 'g'),
                (CASE WHEN u.locale = 'ar' THEN t_ar ELSE t_en END) || E'\n\n' || coalesce((CASE WHEN u.locale = 'ar' THEN b_ar ELSE b_en END) || E'\n\n', '')
                  || 'Sham PMIS. You receive this because an automation rule is set to email its audience.',
                'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
              total := total + 1;
            END LOOP;
            PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
              jsonb_build_object('type', 'email', 'period', p_period, 'target', p_target), left('automatic, rule ' || r.code, 2000));
          END IF;
        ELSE
          IF a ->> 'type' = 'notify' OR public.automation_orchestration_enabled('escalate') THEN
            n := public.automation_flow_notify(p_rule, p_period, p_target, region,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(a ->> 'link', CASE WHEN r.trigger ->> 'kind' = 'weekly_status_missing' THEN '/status-updates'
                    WHEN rec.register_key IS NOT NULL THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
                  coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
            total := total + n;
            IF a ->> 'type' = 'escalate' AND n > 0 THEN
              PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
                jsonb_build_object('type', 'escalate', 'period', p_period, 'target', p_target, 'notified', n), left('automatic, rule ' || r.code, 2000));
            END IF;
          END IF;
        END IF;
      ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook') THEN
        IF public.automation_orchestration_enabled(a ->> 'type') THEN
          n := 0; new_id := NULL;
          IF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
            UPDATE public.register_records SET ball_in_court_user_id = (a ->> 'user_id')::uuid, updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
               AND EXISTS (SELECT 1 FROM public.users ux WHERE ux.id = (a ->> 'user_id')::uuid AND ux.status = 'active' AND ux.deleted_at IS NULL);
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
            to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
            UPDATE public.register_records SET state = to_st, level_opened_at = now(), updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND state <> to_st AND to_st IN ('entry', 'in_review') AND voided_at IS NULL;
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
            UPDATE public.register_records SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', a -> 'value'),
                   version = version + 1, updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
               AND EXISTS (SELECT 1 FROM public.register_fields f
                 WHERE f.register_key = rec.register_key AND f.code = a ->> 'field' AND f.is_active AND NOT f.derived);
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'create' THEN
            IF EXISTS (SELECT 1 FROM public.register_definitions dd WHERE dd.register_key = a ->> 'register_key' AND dd.is_active)
               AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(a -> 'fields', '{}'::jsonb)) kk
                 WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = a ->> 'register_key' AND f.code = kk AND f.is_active AND NOT f.derived)) THEN
              INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
              VALUES (gen_random_uuid(), a ->> 'register_key', nullif(a ->> 'record_type', ''), rec.site_id, coalesce(rec.region_id, region),
                      rec.site_id IS NULL, true, 'entry', NULL, coalesce(a -> 'fields', '{}'::jsonb), 'automation')
              RETURNING id INTO new_id;
              n := 1;
            END IF;
          ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
            INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
            VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
            RETURNING id INTO new_id;
            n := 1;
          ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now() THEN
            FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
              INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
              VALUES (d.id, 'automation_flow', gen_random_uuid(),
                jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger, 'period', p_period,
                                   'target', p_target, 'subject', subj, 'at', clock_timestamp()))
              RETURNING id INTO did;
              IF d.kind = 'email' THEN
                PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
                  coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
                UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
              END IF;
              n := n + 1;
            END LOOP;
          END IF;
          IF n > 0 THEN
            total := total + n;
            PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
              jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target, 'created_record_id', new_id),
              left('automatic, rule ' || r.code, 2000));
            IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records x WHERE x.id = rec.id; END IF;
          END IF;
        END IF;
      ELSIF a ->> 'type' = 'link_proposal' THEN
        SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
        IF FOUND THEN
          SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
          IF FOUND THEN
            INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
            VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register, lt.target_field, pend.before_value, pend.after_value)
            ON CONFLICT (trigger_id, source_record) DO NOTHING;
            IF FOUND THEN
              total := total + 1;
              FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(pend.target_register, pend.target_region) e LOOP
                IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                                 AND x.title = 'Proposed update from a linked record') THEN
                  PERFORM public.notify_emit(ARRAY[h.user_id], 'alert_rule', 'Proposed update from a linked record',
                          'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || lt.target_field || ').', '/link-proposals',
                          NULL, NULL, (SELECT dd.module_key FROM public.register_definitions dd WHERE dd.register_key = pend.target_register), 'none', NULL);
                END IF;
              END LOOP;
            END IF;
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- an action that no longer applies is already skipped by its own checks above; any other error stops the run loudly instead of leaving a claimed fire row with nothing done
      RAISE EXCEPTION 'automation_flow_fire % action %: %', p_rule, i, SQLERRM USING ERRCODE = SQLSTATE;
    END;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION public.automation_emit_dispatch(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f public.automation_flows; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  v_target text; v_period_key text; flows_n int := 0; fired_n int := 0; actions_n int := 0; n int;
  errs jsonb := '[]'::jsonb; tower_gate jsonb; ev text;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_source, '') !~ '^[a-z][a-z0-9_]{1,60}$' OR coalesce(p_event, '') !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'
     OR length(btrim(coalesce(p_dedupe, ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/event', 'code', 'invalid', 'message', 'source and event are codes; dedupe is 1 to 200 chars.'))));
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;
  -- AUTO-05: normalise the emitted name once; stored names are normalised
  -- in the match below, so gate_decided and pmo.gate_decided are one event.
  ev := coalesce(public.queue_normalize_event(p_event), p_event);
  -- AUTO-19/AUTO-18 gate: tower + engines kill switch (gate redefined below).
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'source', p_source, 'event', ev, 'flows', 0, 'fired', 0, 'actions', 0,
      'decision', 'suppressed', 'reason', tower_gate ->> 'reason');
  END IF;
  PERFORM set_config('app.automation_emit', '1', true);
  v_target := coalesce(nullif(subj ->> 'record_id', ''), nullif(subj ->> 'decision_id', ''), nullif(subj ->> 'demand_id', ''),
                     nullif(subj ->> 'project_id', ''), nullif(subj ->> 'subject_id', ''), nullif(subj ->> 'target', ''), p_dedupe);
  -- Canonical, layer-free occurrence identity (P4): occurrence_key wins; source/event never split it.
  v_period_key := 'event:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe));
  FOR f IN SELECT * FROM public.automation_flows x WHERE x.enabled AND (
      (x.trigger ->> 'kind' = 'pmo_event' AND p_source = 'pmo' AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev
        AND (NOT (x.trigger ? 'project_id') OR x.trigger ->> 'project_id' = subj ->> 'project_id')
        AND (NOT (x.trigger ? 'portfolio_id') OR x.trigger ->> 'portfolio_id' = subj ->> 'portfolio_id'))
      OR (x.trigger ->> 'kind' = 'engine_event' AND x.trigger ->> 'source' = p_source AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev)
      OR (x.trigger ->> 'kind' = 'settings_changed' AND p_source = 'settings' AND p_event = 'settings_changed'
          AND (NOT (x.trigger ? 'setting_key') OR x.trigger ->> 'setting_key' = subj ->> 'setting_key')
          AND (NOT (x.trigger ? 'key_prefix') OR subj ->> 'setting_key' LIKE (x.trigger ->> 'key_prefix') || '%'))
      OR (x.trigger ->> 'kind' = 'record_event' AND p_source = 'register'
          AND (NOT (x.trigger ? 'register_key') OR x.trigger ->> 'register_key' = subj ->> 'register_key')
          AND x.trigger ->> 'event' = p_event
          AND ((x.trigger ->> 'event') <> 'field_changed' OR x.trigger ->> 'field' = subj ->> 'field'))
    ) ORDER BY x.code LOOP
    flows_n := flows_n + 1;
    BEGIN
      n := public.automation_flow_fire(f.id, v_period_key, v_target, subj || jsonb_build_object('source', p_source, 'event', p_event));
      IF n > 0 THEN fired_n := fired_n + 1; actions_n := actions_n + n; END IF;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public.automation_flow_fires WHERE rule_id = f.id AND automation_flow_fires.period_key = v_period_key AND automation_flow_fires.target = v_target;
      errs := errs || jsonb_build_object('flow', f.code, 'error', left(SQLERRM, 500));
    END;
  END LOOP;
  IF flows_n > 0 AND NOT EXISTS (SELECT 1 FROM public.audit_log al WHERE al.action = 'automation_event_emit' AND al.after ->> 'occurrence' = v_period_key AND al.after ->> 'target' = v_target) THEN
    PERFORM public.automation_audit_write('automation_event_emit', 'automation_flow', NULL, NULL,
      jsonb_build_object('source', p_source, 'event', ev, 'target', v_target, 'occurrence', v_period_key, 'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs),
      'orchestration event intake');
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event, 'target', v_target,
                            'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'engines_kill_switch_on()', 'engines_dry_run_on()',
    'automation_audit_write(text,text,text,jsonb,jsonb,text)',
    'automation_tower_flows_gate()', 'automation_flow_trigger_errs(jsonb)',
    'automation_flow_fire(uuid,text,text,jsonb)',
    'automation_emit_dispatch(text,text,jsonb,text)'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT ON public.automation_dry_runs TO sham_definer;
    GRANT INSERT ON public.audit_log TO sham_definer;
  END IF;
END $$;
