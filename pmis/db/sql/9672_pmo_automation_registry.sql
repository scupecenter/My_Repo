-- 9672_pmo_automation_registry: PMO bundle J-2, item 2c (the unified automation registry).
-- Mirror: db/sql/9672_pmo_automation_registry.sql (kept byte-identical to prisma/migrations/9672_pmo_automation_registry/migration.sql).
--
-- WHAT THIS ADDS. The registry design is #3471's (migration 4297, I-1): one rule is trigger +
-- conditions + actions, with an owner and an effect (automation_flows + automation_flow_fires, one
-- fire per rule, period key and target). #3471 itself is open and its rebase is blocked on three
-- true-conflict hunks, so this migration adopts the DESIGNED registry here instead of waiting for it
-- (merge order: J-1 first, then J-2, then #3471; #3471's rebase must switch its CREATE TABLE to
-- CREATE TABLE IF NOT EXISTS and accept the 'pmo_event' trigger kind in its validators — see the
-- bundle spec). The two PMO kinds are added:
--   gate_decided   — a gate decision was recorded (emitted by the 9671 delivery trigger);
--   demand_accepted — a demand was accepted and its one project created (emitted by the 9670 trigger).
-- PMO kinds are registered in #3881's notification surface by kind name (pmo_gate_decision,
-- pmo_demand_accepted); the registry itself routes every PMO write through notify_emit — never a raw
-- INSERT into notifications (the 2c fix for #3863's decide and #3471's automation_flow_notify, which
-- both write raw rows; their rebase must route through notify_emit the same way, see the spec).
-- A flow is OFF when registered, like every seeded rule in #3471; a System Admin switches it on.
-- The fire claim (INSERT ON CONFLICT DO NOTHING) makes every emit idempotent: a second emit of the
-- same event fires nothing and notifies nobody new.
-- DEPENDENCIES. #3471 (rebase onto this registry); #3881 (notification kinds catalogue wave);
-- 9670 (demand_accepted emitter), 9671 (gate_decided emitter).
-- RESET. automation_flows is configuration (KEEP); automation_flow_fires is a journal (LOG).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.automation_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  trigger jsonb NOT NULL,
  conditions jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL REFERENCES public.users(id)
);

CREATE TABLE public.automation_flow_fires (
  rule_id uuid NOT NULL REFERENCES public.automation_flows(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  target text NOT NULL,
  fired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, period_key, target)
);

ALTER TABLE public.automation_flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_flows FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.automation_flows FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.automation_flow_fires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_flow_fires FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.automation_flow_fires FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- The PMO event kinds this registry knows, with their subject and their notification kind.
-- gate_decided and demand_accepted are the two kinds item 2c adds; the six tick kinds (item 2d)
-- are scheduled events, not registry trigger kinds, and are listed by pmo_ticks_json().
CREATE OR REPLACE FUNCTION public.pmo_automation_kinds() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('kind', 'gate_decided', 'name_en', 'Gate decided', 'name_ar', 'صدر قرار بوابة',
      'event', 'gate_decided', 'subject', 'stage_gate_decision', 'dedupe', 'decision',
      'notify_kind', 'pmo_gate_decision',
      'description_en', 'A stage gate decision was recorded for a project or a site.',
      'description_ar', 'سُجِّل قرار بوابة مرحلة لمشروع أو موقع.'),
    jsonb_build_object('kind', 'demand_accepted', 'name_en', 'Demand accepted', 'name_ar', 'قُبل طلب',
      'event', 'demand_accepted', 'subject', 'pmo_demand', 'dedupe', 'demand',
      'notify_kind', 'pmo_demand_accepted',
      'description_en', 'A demand was accepted and exactly one project was created for it.',
      'description_ar', 'قُبل طلب وأُنشئ له مشروع واحد بالضبط.'))
$$;

-- Registers one PMO flow: a pmo_event trigger for one of the kinds above, and notify actions.
-- The flow starts OFF (like every seeded rule in #3471); a System Admin switches it on with
-- pmo_automation_flow_set_enabled(). Actions are notify actions only, in #3471's shape:
-- {type: 'notify', audience: {type: 'system_admin' | 'explicit'}, title_en, title_ar, body_en,
-- body_ar, link?}. 'explicit' means the recipients the event itself carries (resolved by the
-- emitting seam); 'system_admin' means the System Admins. No raw notification write exists here:
-- every action is delivered through notify_emit.
CREATE OR REPLACE FUNCTION public.pmo_automation_register(p_kind text, p_code text, p_name_en text, p_name_ar text, p_actions jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  kind_row jsonb; act jsonb; rid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT e INTO kind_row FROM jsonb_array_elements(public.pmo_automation_kinds()) e WHERE e ->> 'kind' = p_kind;
  IF kind_row IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'kind is gate_decided or demand_accepted.'))));
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'code is lowercase letters, digits and dashes, 2 to 61 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) < 1 OR char_length(btrim(p_name_en)) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name_en', 'code', 'invalid', 'message', 'A name of 1 to 200 characters.'))));
  END IF;
  IF p_actions IS NULL OR jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) < 1 OR jsonb_array_length(p_actions) > 10 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', '1 to 10 actions.'))));
  END IF;
  FOR act IN SELECT e FROM jsonb_array_elements(p_actions) e LOOP
    IF act ->> 'type' <> 'notify' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actions/type', 'code', 'invalid', 'message', 'PMO flows notify only.'))));
    END IF;
    IF NOT ((act -> 'audience' ->> 'type') IN ('system_admin', 'explicit')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actions/audience/type', 'code', 'invalid', 'message', 'audience is system_admin or explicit.'))));
    END IF;
    IF (act ->> 'title_en') IS NULL OR (act ->> 'title_ar') IS NULL OR (act ->> 'body_en') IS NULL OR (act ->> 'body_ar') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'A notify action needs title_en, title_ar, body_en and body_ar.'))));
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.automation_flows x WHERE x.code = p_code) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A flow with this code exists.'));
  END IF;
  INSERT INTO public.automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
  VALUES (p_code, btrim(p_name_en), btrim(coalesce(p_name_ar, '')), jsonb_build_object('kind', 'pmo_event', 'event', p_kind),
    NULL, p_actions, false, a, a) RETURNING id INTO rid;
  PERFORM public.log_audit_write('pmo_automation_flow_create', 'automation_flow', rid::text, NULL,
    jsonb_build_object('code', p_code, 'kind', p_kind, 'enabled', false), why);
  RETURN jsonb_build_object('id', rid, 'code', p_code, 'kind', p_kind, 'version', 1, 'enabled', false);
END $$;

-- Switches one PMO flow on or off (System Admin, reason, audited). Switching never loses the flow.
CREATE OR REPLACE FUNCTION public.pmo_automation_flow_set_enabled(p_id uuid, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.automation_flows%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.automation_flows WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF (r.trigger ->> 'kind') IS DISTINCT FROM 'pmo_event' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/id', 'code', 'invalid', 'message', 'Only a PMO flow is switched here.'))));
  END IF;
  UPDATE public.automation_flows SET enabled = p_enabled, version = version + 1, updated_by = a, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_automation_flow_toggle', 'automation_flow', p_id::text,
    jsonb_build_object('enabled', r.enabled), jsonb_build_object('enabled', p_enabled), why);
  RETURN jsonb_build_object('id', p_id, 'code', r.code, 'enabled', p_enabled, 'version', r.version + 1);
END $$;

-- Emits one PMO event to every enabled flow registered for its kind. The fire row is claimed first
-- (INSERT ON CONFLICT DO NOTHING, the #3471 pattern), so a second emit of the same event fires
-- nothing and notifies nobody new. Every action is delivered through notify_emit with dedupe by
-- title — never a raw INSERT. A failed action un-claims its fire row so a later emit retries it,
-- and the failure is reported in the result instead of failing the caller (the emitting seam must
-- never fail an accept or a decision because a notification failed).
CREATE OR REPLACE FUNCTION public.pmo_automation_emit(p_kind text, p_subject jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind_row jsonb; f public.automation_flows%ROWTYPE;
  period_key text; target text; notify_kind text; flows_n int := 0; fired_n int := 0; notified_n int := 0;
  errs jsonb := '[]'::jsonb; act jsonb; recips uuid[]; n int;
  t_en text; t_ar text; b_en text; b_ar text; link text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT e INTO kind_row FROM jsonb_array_elements(public.pmo_automation_kinds()) e WHERE e ->> 'kind' = p_kind;
  IF kind_row IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'kind is gate_decided or demand_accepted.'))));
  END IF;
  notify_kind := kind_row ->> 'notify_kind';
  target := coalesce(p_subject ->> 'decision_id', p_subject ->> 'demand_id', p_subject ->> 'subject_id', p_subject ->> 'target', '');
  period_key := to_char(public.cal_today(), 'YYYY-MM-DD') || ':' || p_kind || ':' || target;
  FOR f IN SELECT * FROM public.automation_flows x
           WHERE x.enabled AND x.trigger ->> 'kind' = 'pmo_event' AND x.trigger ->> 'event' = p_kind ORDER BY x.code LOOP
    flows_n := flows_n + 1;
    INSERT INTO public.automation_flow_fires (rule_id, period_key, target) VALUES (f.id, period_key, target)
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;
    fired_n := fired_n + 1;
    BEGIN
      FOR act IN SELECT e FROM jsonb_array_elements(f.actions) e LOOP
        IF act ->> 'type' IS DISTINCT FROM 'notify' THEN CONTINUE; END IF;
        IF (act -> 'audience' ->> 'type') = 'system_admin' THEN
          SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
        ELSE
          SELECT coalesce(array_agg((e #>> '{}')::uuid), '{}'::uuid[]) INTO recips
            FROM jsonb_array_elements(coalesce(p_subject -> 'recipient_ids', '[]'::jsonb)) e;
        END IF;
        IF coalesce(array_length(recips, 1), 0) = 0 THEN CONTINUE; END IF;
        t_en := replace(replace(replace(replace(coalesce(act ->> 'title_en', ''),
          '{{decision}}', coalesce(p_subject ->> 'decision', '')), '{{gate}}', coalesce(p_subject ->> 'gate_key', '')),
          '{{demand}}', coalesce(p_subject ->> 'demand_id', '')), '{{project}}', coalesce(p_subject ->> 'project_id', ''));
        t_ar := replace(replace(replace(replace(coalesce(act ->> 'title_ar', ''),
          '{{decision}}', coalesce(p_subject ->> 'decision', '')), '{{gate}}', coalesce(p_subject ->> 'gate_key', '')),
          '{{demand}}', coalesce(p_subject ->> 'demand_id', '')), '{{project}}', coalesce(p_subject ->> 'project_id', ''));
        b_en := replace(replace(replace(replace(coalesce(act ->> 'body_en', ''),
          '{{decision}}', coalesce(p_subject ->> 'decision', '')), '{{gate}}', coalesce(p_subject ->> 'gate_key', '')),
          '{{demand}}', coalesce(p_subject ->> 'demand_id', '')), '{{project}}', coalesce(p_subject ->> 'project_id', ''));
        b_ar := replace(replace(replace(replace(coalesce(act ->> 'body_ar', ''),
          '{{decision}}', coalesce(p_subject ->> 'decision', '')), '{{gate}}', coalesce(p_subject ->> 'gate_key', '')),
          '{{demand}}', coalesce(p_subject ->> 'demand_id', '')), '{{project}}', coalesce(p_subject ->> 'project_id', ''));
        link := act ->> 'link';
        n := public.notify_emit(recips, notify_kind, left(t_en, 200), left(b_en, 2000), link, NULL, NULL, 'pmo', 'title', NULL);
        notified_n := notified_n + n;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public.automation_flow_fires
        WHERE rule_id = f.id AND automation_flow_fires.period_key = pmo_automation_emit.period_key
          AND automation_flow_fires.target = pmo_automation_emit.target;
      errs := errs || jsonb_build_object('flow', f.code, 'error', left(SQLERRM, 500));
    END;
  END LOOP;
  RETURN jsonb_build_object('kind', p_kind, 'flows', flows_n, 'fired', fired_n, 'notified', notified_n, 'errors', errs);
END $$;

-- The PMO flows, for the API read: the pmo_event rules with their trigger, actions and switch.
CREATE OR REPLACE FUNCTION public.pmo_automation_flows_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('flows', coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'code', x.code, 'name_en', x.name_en, 'name_ar', x.name_ar,
      'kind', x.trigger ->> 'event', 'trigger', x.trigger, 'actions', x.actions,
      'enabled', x.enabled, 'version', x.version,
      'created_at', x.created_at, 'updated_at', x.updated_at) ORDER BY x.code), '[]'::jsonb),
    'kinds', public.pmo_automation_kinds())
  FROM public.automation_flows x WHERE x.trigger ->> 'kind' = 'pmo_event' $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_automation_kinds()', 'pmo_automation_register(text,text,text,text,jsonb,text)',
    'pmo_automation_flow_set_enabled(uuid,boolean,text)', 'pmo_automation_emit(text,jsonb)',
    'pmo_automation_flows_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_automation_kinds()', 'pmo_automation_register(text,text,text,text,jsonb,text)',
      'pmo_automation_flow_set_enabled(uuid,boolean,text)', 'pmo_automation_emit(text,jsonb)',
      'pmo_automation_flows_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT ON public.automation_flows, public.automation_flow_fires TO pmis_definer';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_flows, public.automation_flow_fires TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.automation_flows, public.automation_flow_fires TO pmis_reset_owner';
END $$;

-- Data reset coverage (0152 pattern, as #3471): rules are configuration (KEEP), the fire log is a
-- journal (LOG). Idempotent: a table already in the plan is left alone, so #3471's later patch is
-- a no-op on both tables.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_flows''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''automation_flows''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_flow_fires''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    EXECUTE replace(def, '''job_runs''', '''job_runs'', ''automation_flow_fires''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_automation_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('automation_flows', 'automation_flow_fires'),
          'kinds', jsonb_build_array('gate_decided', 'demand_accepted'),
          'doors', jsonb_build_array('pmo_automation_register', 'pmo_automation_flow_set_enabled', 'pmo_automation_emit', 'pmo_automation_flows_json')),
        'PMO path: the unified automation registry with the gate_decided and demand_accepted kinds; PMO writes go through notify_emit (migration 9672).');
