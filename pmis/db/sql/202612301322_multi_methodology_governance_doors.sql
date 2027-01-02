-- 202612301322_multi_methodology_governance_doors: stamp guard for the
-- multi-methodology layer (feat/multi-methodology-agile).
-- Legacy migrations apply before YYYYMMDDHHMM stamps in lib-migrate order,
-- so 97033 runs before the governance stamps 202612301320/321, whose
-- governance_effective_config / governance_policy_save definitions would
-- otherwise overwrite the methodology-extended doors. This stamp, sorting
-- immediately after the governance stamps, re-applies the extended doors
-- (default_methodology / methodology_config in the hierarchy, preserved
-- when a governance save omits them) and re-ensures the methodology
-- columns. Additive, SAFE TO REPEAT.
-- Mirror: db/sql/202612301322_multi_methodology_governance_doors.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.governance_scope_policies ADD COLUMN IF NOT EXISTS default_methodology text
  CHECK (default_methodology IS NULL
         OR default_methodology IN ('waterfall','scrum','kanban','hybrid'));
ALTER TABLE public.governance_scope_policies ADD COLUMN IF NOT EXISTS methodology_config jsonb
  CHECK (methodology_config IS NULL OR jsonb_typeof(methodology_config) = 'object');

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
    'prevent_silent_approval','audit_reason_required',
    'default_methodology','methodology_config'] LOOP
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
     audit_reason_required, default_methodology, methodology_config,
     updated_by, updated_reason)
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
     nullif(p_policy ->> 'default_methodology', ''),
     CASE WHEN p_policy ? 'methodology_config' THEN p_policy -> 'methodology_config' END,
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
     default_methodology = CASE WHEN p_policy ? 'default_methodology'
       THEN EXCLUDED.default_methodology ELSE g.default_methodology END,
     methodology_config = CASE WHEN p_policy ? 'methodology_config'
       THEN EXCLUDED.methodology_config ELSE g.methodology_config END,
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

DO $$ DECLARE fn text; BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.governance_effective_config(uuid)',
    'public.governance_policy_save(text,uuid,jsonb,text,int)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
  END LOOP;
END $$;
