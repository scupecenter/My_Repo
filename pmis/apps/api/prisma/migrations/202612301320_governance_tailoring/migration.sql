-- 202612301320_governance_tailoring: governance tailoring unification
-- (feat/governance-tailoring-unification, locked specification).
-- One hierarchical policy table governance_scope_policies
-- (org | portfolio | program | project) with strict inheritance
-- Project > Program > Portfolio > Org, real enforcement of the three
-- governance.project_board_* keys (99950, previously display-only),
-- governance_effective_config() as the single resolution door and
-- resolve_change_authority() as the single routing door for PMO change
-- requests (9692), calling the live cc_authority_eval (999695) for
-- authority-matrix / minor-change evaluation. No parallel committee,
-- board or decision table: Project Board stays steering_committees
-- scope_kind='project' (99950), CCB stays pmo_change_control_boards /
-- pmo_change_decisions (9692). The unified decisions view, the
-- steering_project_board_link enforcement patch and the automation
-- triggers live in guard 202612301321 because they reference objects whose
-- migrations sort after 202612301320 lexicographically (9795, 9920, 99950,
-- 999695). Single-tenant install: no tenant_id column (the product is
-- installed on the customer server; project isolation is by scope_id).
-- Sorts after 9643/9690/9692/12340 and before 9795. Additive,
-- SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202612301320_governance_tailoring/migration.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.governance_scope_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('org','portfolio','program','project')),
  scope_id uuid,
  project_board_mode text CHECK (project_board_mode IS NULL OR project_board_mode IN ('off','optional','required_by_tier')),
  ccb_mode text CHECK (ccb_mode IS NULL OR ccb_mode IN ('separate','project_board','authority_matrix_only')),
  fallback_authority text CHECK (fallback_authority IS NULL OR fallback_authority IN ('steering_committee','pmo','sponsor')),
  tier_rules jsonb CHECK (tier_rules IS NULL OR jsonb_typeof(tier_rules) = 'array'),
  escalation_policy jsonb CHECK (escalation_policy IS NULL OR jsonb_typeof(escalation_policy) = 'object'),
  auto_provision_board_on_tier boolean,
  hide_disabled_modules_in_ui boolean,
  allow_minor_changes_without_board boolean,
  minor_change_max_amount numeric CHECK (minor_change_max_amount IS NULL OR minor_change_max_amount >= 0),
  minor_change_max_days integer CHECK (minor_change_max_days IS NULL OR minor_change_max_days >= 0),
  prevent_silent_approval boolean,
  audit_reason_required boolean,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.users (id),
  updated_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'org') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS governance_scope_policies_scope
  ON public.governance_scope_policies (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE public.governance_scope_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.governance_scope_policies FORCE ROW LEVEL SECURITY;
DO $$ DECLARE roles text; BEGIN
  SELECT string_agg(rolname, ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_definer','sham_definer');
  IF roles IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS governance_scope_policies_definer ON public.governance_scope_policies';
    EXECUTE format('CREATE POLICY governance_scope_policies_definer ON public.governance_scope_policies FOR ALL TO %s USING (true) WITH CHECK (true)', roles);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.governance_scope_policies TO %s', roles);
  END IF;
END $$;
REVOKE ALL ON public.governance_scope_policies FROM PUBLIC;

-- Routing stamp on the one change-request table (9692): where the request
-- was routed, whether the project board acts as CCB, why a fallback was
-- used, and the SLA due time picked up by due_date_escalation_scan
-- (task_due). Sealed historical decisions are never re-routed.
ALTER TABLE public.pmo_change_requests ADD COLUMN IF NOT EXISTS routed_authority text;
ALTER TABLE public.pmo_change_requests ADD COLUMN IF NOT EXISTS acting_as_ccb boolean NOT NULL DEFAULT false;
ALTER TABLE public.pmo_change_requests ADD COLUMN IF NOT EXISTS fallback_reason text;
ALTER TABLE public.pmo_change_requests ADD COLUMN IF NOT EXISTS routed_board_id uuid;
ALTER TABLE public.pmo_change_requests ADD COLUMN IF NOT EXISTS due_at timestamptz;

-- Org default row, derived from the three legacy keys so an existing
-- install keeps its behaviour: enabled=false -> mode 'off',
-- required_for_high_value=true -> 'required_by_tier', else 'optional'.
INSERT INTO public.governance_scope_policies
  (scope_type, scope_id, project_board_mode, ccb_mode, fallback_authority,
   tier_rules, escalation_policy, auto_provision_board_on_tier,
   hide_disabled_modules_in_ui, allow_minor_changes_without_board,
   minor_change_max_amount, minor_change_max_days, prevent_silent_approval,
   audit_reason_required, updated_reason)
SELECT 'org', NULL,
  CASE WHEN coalesce((SELECT (value)::boolean FROM public.settings WHERE key = 'governance.project_board_required_for_high_value'), false)
         THEN 'required_by_tier'
       WHEN coalesce((SELECT (value)::boolean FROM public.settings WHERE key = 'governance.project_board_enabled'), false)
         THEN 'optional' ELSE 'off' END,
  'separate', 'steering_committee',
  '[{"tier":"standard","min_budget":null,"max_budget":null,"risk_level":null,"requires_project_board":false,"ccb_mode_override":null,"sla_hours":72,"quorum_min":1}]'::jsonb,
  jsonb_build_object('policy', coalesce((SELECT value FROM public.settings WHERE key = 'governance.project_board_default_escalation_policy'), '"parent_steering"'::jsonb),
                     'sla_hours', 72, 'reminder_hours', 24, 'absence_delegation', true),
  true, true, false, NULL, NULL, true, true,
  'Governance tailoring org default (migration 202612301320), derived from the 99950 keys.'
WHERE NOT EXISTS (SELECT 1 FROM public.governance_scope_policies WHERE scope_type = 'org');

-- Settings registry: the tailoring surface is declared once, with the
-- real screen, so no key stays display-only.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('governance.tailoring', '{"enabled":true}'::jsonb,
   'Governance tailoring unification (202612301320): hierarchical scope policies over governance_scope_policies.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('governance.tailoring', 'pmo', 'object', '{"enabled":true}'::jsonb, 'governance_policy_save', '/admin/settings/alerts/governance-tailoring',
   'Governance tailoring (migration 202612301320): Project Board mode, CCB mode, fallback authority, tier rules and escalation per org/portfolio/program/project scope.',
   'settings registry governance tailoring (202612301320)', now(), ARRAY['global'], '{}'::jsonb,
   '{"control":"json","section":"pmo/governance","label_en":"Governance tailoring","label_ar":"تفصيل الحوكمة","order":107}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/governance-tailoring","en":"Governance tailoring settings","ar":"إعدادات تفصيل الحوكمة"},{"surface":"api","route":"settings/governance/tailoring","en":"Governance tailoring door","ar":"باب تفصيل الحوكمة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
-- Point the three legacy keys at the real screen (99950 declared a
-- section that never existed); values stay as deprecated aliases synced
-- from the org policy by governance_policy_save.
UPDATE public.settings_registry
   SET screen = '/admin/settings/alerts/governance-tailoring',
       editor = editor || '{"section":"pmo/governance"}'::jsonb
 WHERE key IN ('governance.project_board_enabled',
               'governance.project_board_default_escalation_policy',
               'governance.project_board_required_for_high_value');

-- The single resolution door. Strict hierarchy
-- Project > Program > Portfolio > Org, per field, with a source_map
-- naming where every effective value came from. Tier is matched from
-- tier_rules against the programme budget (projects carry no budget
-- column; pmo_programmes.budget_amount is the live figure).
CREATE OR REPLACE FUNCTION public.governance_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_programme uuid; v_portfolio uuid; v_budget numeric;
  org public.governance_scope_policies%ROWTYPE;
  pf public.governance_scope_policies%ROWTYPE;
  pg public.governance_scope_policies%ROWTYPE;
  pj public.governance_scope_policies%ROWTYPE;
  eff jsonb := '{}'::jsonb; src jsonb := '{}'::jsonb;
  f text; val jsonb; tier jsonb; board uuid;
BEGIN
  SELECT programme_id INTO v_programme FROM public.pmo_programme_projects WHERE project_id = p_project_id;
  SELECT portfolio_id INTO v_portfolio FROM public.pmo_portfolio_projects WHERE project_id = p_project_id;
  SELECT budget_amount INTO v_budget FROM public.pmo_programmes WHERE id = v_programme;
  SELECT * INTO org FROM public.governance_scope_policies WHERE scope_type = 'org';
  SELECT * INTO pf FROM public.governance_scope_policies WHERE scope_type = 'portfolio' AND scope_id = v_portfolio;
  SELECT * INTO pg FROM public.governance_scope_policies WHERE scope_type = 'program' AND scope_id = v_programme;
  SELECT * INTO pj FROM public.governance_scope_policies WHERE scope_type = 'project' AND scope_id = p_project_id;
  FOREACH f IN ARRAY ARRAY['project_board_mode','ccb_mode','fallback_authority','tier_rules',
    'escalation_policy','auto_provision_board_on_tier','hide_disabled_modules_in_ui',
    'allow_minor_changes_without_board','minor_change_max_amount','minor_change_max_days',
    'prevent_silent_approval','audit_reason_required'] LOOP
    val := NULL;
    IF pj.id IS NOT NULL AND (to_jsonb(pj) -> f) IS NOT NULL AND (to_jsonb(pj) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pj) -> f; src := src || jsonb_build_object(f, 'project');
    ELSIF pg.id IS NOT NULL AND (to_jsonb(pg) -> f) IS NOT NULL AND (to_jsonb(pg) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pg) -> f; src := src || jsonb_build_object(f, 'program');
    ELSIF pf.id IS NOT NULL AND (to_jsonb(pf) -> f) IS NOT NULL AND (to_jsonb(pf) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pf) -> f; src := src || jsonb_build_object(f, 'portfolio');
    ELSIF org.id IS NOT NULL AND (to_jsonb(org) -> f) IS NOT NULL AND (to_jsonb(org) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(org) -> f; src := src || jsonb_build_object(f, 'org');
    END IF;
    eff := eff || jsonb_build_object(f, val);
  END LOOP;
  SELECT r INTO tier FROM jsonb_array_elements(coalesce(eff -> 'tier_rules', '[]'::jsonb)) r
   WHERE (r ->> 'min_budget' IS NULL OR v_budget IS NULL OR v_budget >= (r ->> 'min_budget')::numeric)
     AND (r ->> 'max_budget' IS NULL OR v_budget IS NULL OR v_budget <= (r ->> 'max_budget')::numeric)
   ORDER BY coalesce((r ->> 'min_budget')::numeric, 0) DESC LIMIT 1;
  IF tier IS NOT NULL AND tier ->> 'ccb_mode_override' IS NOT NULL THEN
    eff := eff || jsonb_build_object('ccb_mode', tier -> 'ccb_mode_override');
    src := src || jsonb_build_object('ccb_mode', 'tier_rule');
  END IF;
  SELECT id INTO board FROM public.steering_committees
   WHERE scope_kind = 'project' AND project_id = p_project_id AND enabled
   ORDER BY created_at LIMIT 1;
  RETURN eff || jsonb_build_object(
    'project_id', p_project_id, 'programme_id', v_programme, 'portfolio_id', v_portfolio,
    'budget_amount', v_budget, 'tier', tier,
    'effective_ccb_board_id', CASE WHEN eff ->> 'ccb_mode' = 'project_board' THEN board END,
    'project_board_id', board, 'source_map', src);
END $$;

-- The single routing door for one PMO change request (9692).
-- authority_matrix_only / eligible minor change -> live cc_authority_eval
-- (999695) on the linked register record when present;
-- ccb_mode=project_board with an active board -> the board acts as CCB
-- (acting_as_ccb, zero member copying); without a board -> the
-- configured fallback_authority with fallback_reason recorded;
-- separate -> the 9692 CCB tables exclusively. Open pending requests
-- only: a sealed historical decision is never re-routed.
CREATE OR REPLACE FUNCTION public.resolve_change_authority(p_change_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_change_requests%ROWTYPE; cfg jsonb; ev jsonb;
  amount numeric; days numeric; minor boolean; authority text;
  acting boolean := false; fb text; board uuid; sla int;
BEGIN
  -- grant-gate: routing door called by the API door and by policy save re-routing; writes only the routing stamp on the named change request
  IF public.app_actor() IS NULL AND session_user NOT IN ('sham_definer') THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change_request_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.status IN ('approved','rejected','withdrawn','implemented') THEN
    RETURN jsonb_build_object('change_id', c.id, 'routed_authority', c.routed_authority,
      'acting_as_ccb', c.acting_as_ccb, 'fallback_reason', c.fallback_reason,
      'sealed', true, 'note', 'sealed historical decision is never re-routed');
  END IF;
  cfg := public.governance_effective_config(c.project_id);
  amount := abs(public.cc_num(c.impact_jsonb, 'cost_impact'));
  days := abs(public.cc_num(c.impact_jsonb, 'schedule_impact_days'));
  minor := coalesce((cfg ->> 'allow_minor_changes_without_board')::boolean, false)
       AND (cfg ->> 'minor_change_max_amount' IS NULL OR amount IS NULL
            OR amount <= (cfg ->> 'minor_change_max_amount')::numeric)
       AND (cfg ->> 'minor_change_max_days' IS NULL OR days IS NULL
            OR days <= (cfg ->> 'minor_change_max_days')::numeric);
  IF minor OR cfg ->> 'ccb_mode' = 'authority_matrix_only' THEN
    authority := 'authority_matrix';
    IF to_regclass('public.register_records') IS NOT NULL THEN
      BEGIN
        ev := public.cc_authority_eval(
          (SELECT register_record_id FROM public.pmo_change_requests WHERE id = c.id),
          jsonb_build_object('cost_impact', amount, 'schedule_impact_days', days));
      EXCEPTION WHEN OTHERS THEN ev := NULL;
      END;
    END IF;
  ELSIF cfg ->> 'ccb_mode' = 'project_board' THEN
    board := nullif(cfg ->> 'project_board_id', '')::uuid;
    IF board IS NOT NULL THEN
      authority := 'project_board'; acting := true;
    ELSE
      authority := cfg ->> 'fallback_authority';
      fb := 'ccb_mode=project_board but no active project board for this project';
    END IF;
  ELSE
    authority := 'ccb'; board := c.board_id;
  END IF;
  sla := coalesce((cfg #>> '{tier,sla_hours}')::int,
                  (cfg #>> '{escalation_policy,sla_hours}')::int, 72);
  UPDATE public.pmo_change_requests
     SET routed_authority = authority, acting_as_ccb = acting,
         fallback_reason = fb, routed_board_id = board,
         due_at = coalesce(due_at, now() + make_interval(hours => sla)),
         updated_at = now()
   WHERE id = c.id;
  PERFORM public.automation_emit_event('governance', 'governance.change_routed',
    jsonb_build_object('change_id', c.id, 'project_id', c.project_id,
      'routed_authority', authority, 'acting_as_ccb', acting,
      'fallback_reason', fb, 'due_at', now() + make_interval(hours => sla)),
    'governance.change_routed:' || c.id::text || ':' || authority);
  RETURN jsonb_build_object('change_id', c.id, 'routed_authority', authority,
    'acting_as_ccb', acting, 'fallback_reason', fb, 'routed_board_id', board,
    'authority_eval', ev, 'effective_config', cfg, 'sealed', false);
END $$;

-- Read door: one scope policy (or the org default) as JSON.
CREATE OR REPLACE FUNCTION public.governance_policy_get(p_scope_type text, p_scope_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.governance_scope_policies%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.governance_scope_policies
   WHERE scope_type = p_scope_type AND scope_id IS NOT DISTINCT FROM p_scope_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('scope_type', p_scope_type, 'scope_id', p_scope_id,
      'inherited', true, 'version', 0);
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('inherited', false);
END $$;

-- Write door: reason + If-Match version enforced here for direct SQL
-- callers too; org saves sync the three legacy keys (deprecated aliases
-- read/reflect the org policy, never display-only again), emit
-- governance.policy_updated and re-route open pending requests only.
CREATE OR REPLACE FUNCTION public.governance_policy_save(
  p_scope_type text, p_scope_id uuid, p_policy jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.governance_scope_policies%ROWTYPE; r jsonb; ch uuid;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type NOT IN ('org','portfolio','program','project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'unknown scope_type'));
  END IF;
  SELECT * INTO cur FROM public.governance_scope_policies
   WHERE scope_type = p_scope_type AND scope_id IS NOT DISTINCT FROM p_scope_id FOR UPDATE;
  IF FOUND AND p_version IS NOT NULL AND p_version <> cur.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  INSERT INTO public.governance_scope_policies AS g
    (scope_type, scope_id, project_board_mode, ccb_mode, fallback_authority,
     tier_rules, escalation_policy, auto_provision_board_on_tier,
     hide_disabled_modules_in_ui, allow_minor_changes_without_board,
     minor_change_max_amount, minor_change_max_days, prevent_silent_approval,
     audit_reason_required, updated_by, updated_reason)
  VALUES (p_scope_type, p_scope_id,
     p_policy ->> 'project_board_mode', p_policy ->> 'ccb_mode',
     p_policy ->> 'fallback_authority', p_policy -> 'tier_rules',
     p_policy -> 'escalation_policy',
     (p_policy ->> 'auto_provision_board_on_tier')::boolean,
     (p_policy ->> 'hide_disabled_modules_in_ui')::boolean,
     (p_policy ->> 'allow_minor_changes_without_board')::boolean,
     (p_policy ->> 'minor_change_max_amount')::numeric,
     (p_policy ->> 'minor_change_max_days')::int,
     (p_policy ->> 'prevent_silent_approval')::boolean,
     (p_policy ->> 'audit_reason_required')::boolean,
     a, btrim(p_reason))
  ON CONFLICT (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET
     project_board_mode = EXCLUDED.project_board_mode,
     ccb_mode = EXCLUDED.ccb_mode,
     fallback_authority = EXCLUDED.fallback_authority,
     tier_rules = EXCLUDED.tier_rules,
     escalation_policy = EXCLUDED.escalation_policy,
     auto_provision_board_on_tier = EXCLUDED.auto_provision_board_on_tier,
     hide_disabled_modules_in_ui = EXCLUDED.hide_disabled_modules_in_ui,
     allow_minor_changes_without_board = EXCLUDED.allow_minor_changes_without_board,
     minor_change_max_amount = EXCLUDED.minor_change_max_amount,
     minor_change_max_days = EXCLUDED.minor_change_max_days,
     prevent_silent_approval = EXCLUDED.prevent_silent_approval,
     audit_reason_required = EXCLUDED.audit_reason_required,
     version = g.version + 1, updated_by = a,
     updated_reason = btrim(p_reason), updated_at = now()
  RETURNING to_jsonb(g) INTO r;
  IF p_scope_type = 'org' THEN
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') <> 'off'),
           updated_at = now() WHERE key = 'governance.project_board_enabled';
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') = 'required_by_tier'),
           updated_at = now() WHERE key = 'governance.project_board_required_for_high_value';
    UPDATE public.settings SET value = coalesce(r #> '{escalation_policy,policy}', '"parent_steering"'::jsonb),
           updated_at = now() WHERE key = 'governance.project_board_default_escalation_policy';
  END IF;
  PERFORM public.log_audit_write('governance_policy_save', 'governance_scope_policy',
    coalesce(p_scope_id::text, 'org'), coalesce(to_jsonb(cur), '{}'::jsonb), r, btrim(p_reason));
  PERFORM public.automation_emit_event('governance', 'governance.policy_updated',
    jsonb_build_object('scope_type', p_scope_type, 'scope_id', p_scope_id,
                       'version', (r ->> 'version')::int),
    'governance.policy_updated:' || p_scope_type || ':' || coalesce(p_scope_id::text, 'org')
      || ':' || (r ->> 'version'));
  FOR ch IN SELECT id FROM public.pmo_change_requests
             WHERE status IN ('submitted','under_review')
               AND (p_scope_type = 'org'
                    OR (p_scope_type = 'project' AND project_id = p_scope_id)
                    OR (p_scope_type = 'program' AND programme_id = p_scope_id)
                    OR (p_scope_type = 'portfolio' AND portfolio_id = p_scope_id))
  LOOP
    PERFORM public.resolve_change_authority(ch);
  END LOOP;
  RETURN r || jsonb_build_object('inherited', false);
END $$;

-- Reset door: delete the scope row, back to inherited.
CREATE OR REPLACE FUNCTION public.governance_policy_reset(
  p_scope_type text, p_scope_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type = 'org' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'the org default cannot be reset'));
  END IF;
  DELETE FROM public.governance_scope_policies
   WHERE scope_type = p_scope_type AND scope_id IS NOT DISTINCT FROM p_scope_id;
  PERFORM public.log_audit_write('governance_policy_reset', 'governance_scope_policy',
    coalesce(p_scope_id::text, 'org'), '{}'::jsonb, '{}'::jsonb, btrim(p_reason));
  RETURN public.governance_policy_get(p_scope_type, p_scope_id);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'governance_effective_config(uuid)','resolve_change_authority(uuid)',
    'governance_policy_get(text,uuid)',
    'governance_policy_save(text,uuid,jsonb,text,int)',
    'governance_policy_reset(text,uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.governance_effective_config(uuid),
      public.resolve_change_authority(uuid), public.governance_policy_get(text,uuid),
      public.governance_policy_save(text,uuid,jsonb,text,int),
      public.governance_policy_reset(text,uuid,text) TO sham_app, sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.governance_effective_config(uuid),
      public.resolve_change_authority(uuid), public.governance_policy_get(text,uuid),
      public.governance_policy_save(text,uuid,jsonb,text,int),
      public.governance_policy_reset(text,uuid,text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'governance_tailoring_applied', 'setting', 'governance.tailoring',
       jsonb_build_object('migration', 202612301320, 'scopes', jsonb_build_array('org','portfolio','program','project')),
       'Governance tailoring unification (migration 202612301320).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'governance_tailoring_applied');
