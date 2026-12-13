-- 9629_pmo_type_settings (PMO-13, decision PMO-D01): the PMO type setting.
-- Mirror: db/sql/9629_pmo_type_settings.sql (kept byte-identical).
--
-- The PMO type is a setting, not a feature switch: `supportive`, `controlling`, `directive` or `strategic`.
-- Every feature and every setting stays available in every type; the type changes governance behavior only:
-- who approves, whether compliance is mandatory, and whether the office manages directly. The type starts in
-- `controlling` and is switchable at any time; switching changes the governance behavior and nothing else, so
-- no feature or setting is ever lost. This is the setting PMO-01/PMO-02/PMO-03 and every other PMO item read.
--
-- WHAT THIS ADDS. The global setting key `pmo.type` in the `settings` table (the global layer; the per-setting
-- door below owns it, as the scoped doors leave the global layer to its own doors), and four functions:
--   1. pmo_governance(p_type): the governance behavior of one type (approval_routing, compliance_mandatory,
--      direct_management, decision_rights, gates_features, gates_settings). Pure table, no database reads.
--      pmo_types_all() returns the four rows in order, for the settings page that compares them.
--   2. pmo_type_get(): the effective type with its governance and its source (`global` when the row exists,
--      `default` when it does not — the default is `controlling`), plus the governance of all four types
--      (`types`) for the settings page that compares them. Needs `admin.settings` view or edit.
--   3. pmo_type_set(p_type, p_reason): the guarded write (`admin.settings` edit for all regions, reason,
--      audited `pmo_type_update` with the type before and after). Returns the new type, its governance and
--      the previous type. An unknown type is refused with 422 `validation_failed` on `/type`.
-- No table, no trigger, no permission key, no role or grant change. The `admin.settings` screen already
-- exists in the permission catalogue; reads and writes use it, as the other settings doors do.

-- The governance behavior of one PMO type. The type changes governance behavior only: gates_features and
-- gates_settings are false for every type, so no type ever hides a feature or a setting.
CREATE OR REPLACE FUNCTION pmo_governance(p_type text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text := btrim(coalesce(p_type, ''));
BEGIN
  IF t = 'supportive' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'project', 'compliance_mandatory', false, 'direct_management', false, 'decision_rights', 'project', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'controlling' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'pmo_approval', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'pmo', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'directive' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'pmo_decides', 'compliance_mandatory', true, 'direct_management', true, 'decision_rights', 'pmo', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'strategic' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'portfolio_board', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'portfolio_board', 'gates_features', false, 'gates_settings', false);
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/type', 'invalid', 'type is supportive, controlling, directive or strategic.')));
    RETURN NULL;
  END IF;
END
$$;

-- The governance behavior of all four types, in order, for the settings page that compares them.
CREATE OR REPLACE FUNCTION pmo_types_all() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(public.pmo_governance('supportive'), public.pmo_governance('controlling'), public.pmo_governance('directive'), public.pmo_governance('strategic'))
$$;

-- The effective PMO type with its governance. A missing or unreadable row reads as the default, `controlling`.
CREATE OR REPLACE FUNCTION pmo_type_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; t text;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo type: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.type';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'string' AND (v #>> '{}') IN ('supportive', 'controlling', 'directive', 'strategic') THEN
    t := v #>> '{}';
    RETURN jsonb_build_object('type', t, 'governance', public.pmo_governance(t), 'source', 'global', 'types', public.pmo_types_all());
  END IF;
  RETURN jsonb_build_object('type', 'controlling', 'governance', public.pmo_governance('controlling'), 'source', 'default', 'types', public.pmo_types_all());
END
$$;

-- Guarded write: switch the PMO type (admin.settings edit for all regions, reason, audited `pmo_type_update`).
-- Switching changes the governance behavior only; no feature or setting is touched, so nothing is lost.
CREATE OR REPLACE FUNCTION pmo_type_set(p_type text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE type_ text := btrim(coalesce(p_type, '')); v jsonb; prev text; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  -- Validates the type (raises validation_failed on anything else).
  PERFORM public.pmo_governance(type_);
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.type';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'string' AND (v #>> '{}') IN ('supportive', 'controlling', 'directive', 'strategic') THEN
    prev := v #>> '{}';
  ELSE
    prev := 'controlling';
  END IF;
  before := CASE WHEN v IS NULL THEN NULL ELSE jsonb_build_object('type', prev) END;
  after := jsonb_build_object('type', type_);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.type', to_jsonb(type_), 'PMO type (PMO-13): supportive, controlling, directive or strategic. Governance behavior only; every feature and setting stays available in every type.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('pmo_type_update', 'setting', 'pmo.type', before, after, btrim(p_reason));
  RETURN jsonb_build_object('type', type_, 'governance', public.pmo_governance(type_), 'previous_type', prev, 'source', 'global');
END
$$;

-- The default: controlling, until an admin switches it. A row an admin already saved is left alone.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.type', '"controlling"'::jsonb, 'PMO type (PMO-13): supportive, controlling, directive or strategic. Governance behavior only; every feature and setting stays available in every type.', now())
ON CONFLICT (key) DO NOTHING;

-- GOVERNANCE LIMITS (architecture P5, 2026-12-12): financial delegation bands, management-by-exception
-- tolerances and risk appetite/reserve, as complete settings in the same carrier. One document
-- ('pmo.governance_limits'), every enforcement switch OFF by default: while OFF the check doors answer
-- enforced=false / allowed=true and nothing in the system changes behaviour. The admin only chooses,
-- activates and adds data on Settings > Data > PMO type; reason + audit on save, If-Match version.
-- Consumers (stage gates #3871 today; finance/benefits doors as they merge) call the check doors and
-- never re-derive a limit: pmo_delegation_check(role, amount, currency),
-- pmo_tolerance_check(metric, deviation), pmo_risk_check(exposure, reserve_pct). No FX is invented:
-- a currency different from the configured one is refused as currency_mismatch for a human decision.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.governance_limits',
  '{"version":0,"enabled":false,"financial_delegation":{"enabled":false,"currency":"LYD","bands":{"project_manager":0,"programme_manager":0,"pmo":0,"portfolio_board":0},"require_second_approver_above":null},"tolerances":{"enabled":false,"cost_pct":10,"schedule_days":30,"scope_pct":5,"benefit_pct":10,"escalate_to":"pmo"},"risk":{"enabled":false,"appetite":"low","max_single_exposure":0,"reserve_pct":0,"reserve_release_requires":"pmo"},"compliance":{"enabled":false,"required_checks":[]}}'::jsonb,
  'PMO governance limits (P5): financial delegation, exception tolerances, risk appetite/reserve. All enforcement OFF by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION pmo_governance_limits_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"version":0,"enabled":false,"financial_delegation":{"enabled":false,"currency":"LYD","bands":{"project_manager":0,"programme_manager":0,"pmo":0,"portfolio_board":0},"require_second_approver_above":null},"tolerances":{"enabled":false,"cost_pct":10,"schedule_days":30,"scope_pct":5,"benefit_pct":10,"escalate_to":"pmo"},"risk":{"enabled":false,"appetite":"low","max_single_exposure":0,"reserve_pct":0,"reserve_release_requires":"pmo"},"compliance":{"enabled":false,"required_checks":[]}}'::jsonb
$$;

CREATE OR REPLACE FUNCTION pmo_governance_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d jsonb := public.pmo_governance_limits_defaults(); v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo governance limits: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.governance_limits';
  RETURN jsonb_build_object(
    'version', coalesce((v ->> 'version')::int, 0),
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'financial_delegation', (d -> 'financial_delegation') || coalesce(v -> 'financial_delegation', '{}'::jsonb),
    'tolerances', (d -> 'tolerances') || coalesce(v -> 'tolerances', '{}'::jsonb),
    'risk', (d -> 'risk') || coalesce(v -> 'risk', '{}'::jsonb),
    'compliance', (d -> 'compliance') || coalesce(v -> 'compliance', '{}'::jsonb));
END
$$;

-- Internal read for the check doors (no admin gate: a decision door must be able to ask).
CREATE OR REPLACE FUNCTION pmo_governance_limits_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'version', coalesce((v ->> 'version')::int, 0),
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'financial_delegation', (d -> 'financial_delegation') || coalesce(v -> 'financial_delegation', '{}'::jsonb),
    'tolerances', (d -> 'tolerances') || coalesce(v -> 'tolerances', '{}'::jsonb),
    'risk', (d -> 'risk') || coalesce(v -> 'risk', '{}'::jsonb),
    'compliance', (d -> 'compliance') || coalesce(v -> 'compliance', '{}'::jsonb))
  FROM (SELECT public.pmo_governance_limits_defaults() AS d) dd
  LEFT JOIN public.settings s ON s.key = 'pmo.governance_limits'
  CROSS JOIN LATERAL (SELECT s.value AS v) vv
$$;

CREATE OR REPLACE FUNCTION admin_save_pmo_governance_limits(p_cfg jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n numeric;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'required', 'A governance limits document is required.'))));
  END IF;
  IF p_cfg - 'enabled' - 'financial_delegation' - 'tolerances' - 'risk' - 'compliance' - 'version' <> '{}'::jsonb THEN
    errs := errs || public.reg_err_item('/', 'unknown_key', 'Unknown governance limit.');
  END IF;
  FOREACH k IN ARRAY ARRAY['project_manager','programme_manager','pmo','portfolio_board'] LOOP
    n := (p_cfg -> 'financial_delegation' -> 'bands' ->> k)::numeric;
    IF n IS NOT NULL AND (n < 0 OR n > 1000000000000) THEN
      errs := errs || public.reg_err_item('/financial_delegation/bands/' || k, 'invalid', '0 to 1000000000000.');
    END IF;
  END LOOP;
  IF coalesce(p_cfg -> 'financial_delegation' ->> 'currency', 'LYD') !~ '^[A-Z]{3}$' THEN
    errs := errs || public.reg_err_item('/financial_delegation/currency', 'invalid', 'A 3-letter currency code.');
  END IF;
  FOREACH k IN ARRAY ARRAY['cost_pct','scope_pct','benefit_pct'] LOOP
    n := (p_cfg -> 'tolerances' ->> k)::numeric;
    IF n IS NOT NULL AND (n < 0 OR n > 1000) THEN errs := errs || public.reg_err_item('/tolerances/' || k, 'invalid', '0 to 1000 percent.'); END IF;
  END LOOP;
  n := (p_cfg -> 'tolerances' ->> 'schedule_days')::numeric;
  IF n IS NOT NULL AND (n < 0 OR n > 3650) THEN errs := errs || public.reg_err_item('/tolerances/schedule_days', 'invalid', '0 to 3650 days.'); END IF;
  IF coalesce(p_cfg -> 'tolerances' ->> 'escalate_to', 'pmo') NOT IN ('programme_manager','pmo','portfolio_board') THEN
    errs := errs || public.reg_err_item('/tolerances/escalate_to', 'invalid', 'programme_manager, pmo or portfolio_board.');
  END IF;
  IF coalesce(p_cfg -> 'risk' ->> 'appetite', 'low') NOT IN ('low','moderate','high') THEN
    errs := errs || public.reg_err_item('/risk/appetite', 'invalid', 'low, moderate or high.');
  END IF;
  n := (p_cfg -> 'risk' ->> 'reserve_pct')::numeric;
  IF n IS NOT NULL AND (n < 0 OR n > 100) THEN errs := errs || public.reg_err_item('/risk/reserve_pct', 'invalid', '0 to 100 percent.'); END IF;
  n := (p_cfg -> 'risk' ->> 'max_single_exposure')::numeric;
  IF n IS NOT NULL AND n < 0 THEN errs := errs || public.reg_err_item('/risk/max_single_exposure', 'invalid', 'Not negative.'); END IF;
  IF coalesce(p_cfg -> 'risk' ->> 'reserve_release_requires', 'pmo') NOT IN ('programme_manager','pmo','portfolio_board') THEN
    errs := errs || public.reg_err_item('/risk/reserve_release_requires', 'invalid', 'programme_manager, pmo or portfolio_board.');
  END IF;
  IF p_cfg ? 'compliance' THEN
    IF jsonb_typeof(p_cfg -> 'compliance' -> 'required_checks') IS DISTINCT FROM 'array'
       OR jsonb_array_length(coalesce(p_cfg -> 'compliance' -> 'required_checks', '[]'::jsonb)) > 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p_cfg -> 'compliance' -> 'required_checks', '[]'::jsonb)) c
                   WHERE c !~ '^[a-z][a-z0-9_]{1,60}$') THEN
      errs := errs || public.reg_err_item('/compliance/required_checks', 'invalid', 'Up to 50 check codes.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.governance_limits', '{"version":0}'::jsonb, 'PMO governance limits (P5).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.governance_limits' FOR UPDATE;
  cur := public.pmo_governance_limits_cfg();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur;
  after := jsonb_build_object(
    'version', (cur ->> 'version')::int + 1,
    'enabled', coalesce((p_cfg ->> 'enabled')::boolean, false),
    'financial_delegation', (cur -> 'financial_delegation') || coalesce(p_cfg -> 'financial_delegation', '{}'::jsonb),
    'tolerances', (cur -> 'tolerances') || coalesce(p_cfg -> 'tolerances', '{}'::jsonb),
    'risk', (cur -> 'risk') || coalesce(p_cfg -> 'risk', '{}'::jsonb),
    'compliance', (cur -> 'compliance') || coalesce(p_cfg -> 'compliance', '{}'::jsonb));
  UPDATE public.settings SET value = after, updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'pmo.governance_limits';
  PERFORM public.log_audit_write('pmo_governance_limits_update', 'setting', 'pmo.governance_limits', before, after, btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION pmo_delegation_check(p_role text, p_amount numeric, p_currency text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_governance_limits_cfg(); fd jsonb; roles text[] := ARRAY['project_manager','programme_manager','pmo','portfolio_board'];
  lim numeric; req text; r text;
BEGIN
  fd := cfg -> 'financial_delegation';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR NOT coalesce((fd ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enforced', false, 'allowed', true, 'required_role', NULL, 'reason_code', 'off');
  END IF;
  IF p_role IS NULL OR NOT (p_role = ANY (roles)) OR p_amount IS NULL OR p_amount < 0 THEN
    RETURN jsonb_build_object('enforced', true, 'allowed', false, 'required_role', 'portfolio_board', 'reason_code', 'invalid');
  END IF;
  IF p_currency IS NOT NULL AND upper(p_currency) <> (fd ->> 'currency') THEN
    RETURN jsonb_build_object('enforced', true, 'allowed', false, 'required_role', 'portfolio_board',
      'currency', fd ->> 'currency', 'reason_code', 'currency_mismatch');
  END IF;
  lim := coalesce((fd -> 'bands' ->> p_role)::numeric, 0);
  IF p_amount <= lim THEN
    RETURN jsonb_build_object('enforced', true, 'allowed', true, 'required_role', p_role, 'limit', lim,
      'currency', fd ->> 'currency',
      'second_approver_required', (fd ->> 'require_second_approver_above') IS NOT NULL
        AND p_amount > (fd ->> 'require_second_approver_above')::numeric,
      'reason_code', 'within_band');
  END IF;
  FOREACH r IN ARRAY roles LOOP
    IF p_amount <= coalesce((fd -> 'bands' ->> r)::numeric, 0) THEN req := r; EXIT; END IF;
  END LOOP;
  RETURN jsonb_build_object('enforced', true, 'allowed', false, 'required_role', coalesce(req, 'portfolio_board'),
    'limit', lim, 'currency', fd ->> 'currency', 'reason_code', 'above_band');
END
$$;

CREATE OR REPLACE FUNCTION pmo_tolerance_check(p_metric text, p_deviation numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_governance_limits_cfg(); tol jsonb; lim numeric;
BEGIN
  tol := cfg -> 'tolerances';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR NOT coalesce((tol ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enforced', false, 'within', true, 'escalate_to', NULL, 'reason_code', 'off');
  END IF;
  IF p_metric NOT IN ('cost_pct','schedule_days','scope_pct','benefit_pct') OR p_deviation IS NULL THEN
    RETURN jsonb_build_object('enforced', true, 'within', false, 'escalate_to', tol ->> 'escalate_to', 'reason_code', 'invalid');
  END IF;
  lim := coalesce((tol ->> p_metric)::numeric, 0);
  RETURN jsonb_build_object('enforced', true, 'within', abs(p_deviation) <= lim, 'limit', lim,
    'escalate_to', CASE WHEN abs(p_deviation) <= lim THEN NULL ELSE tol ->> 'escalate_to' END,
    'reason_code', CASE WHEN abs(p_deviation) <= lim THEN 'within_tolerance' ELSE 'exception' END);
END
$$;

CREATE OR REPLACE FUNCTION pmo_risk_check(p_exposure numeric, p_reserve_pct numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_governance_limits_cfg(); rk jsonb; ok boolean;
BEGIN
  rk := cfg -> 'risk';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR NOT coalesce((rk ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enforced', false, 'allowed', true, 'appetite', rk ->> 'appetite', 'reason_code', 'off');
  END IF;
  ok := coalesce(p_exposure, 0) <= coalesce((rk ->> 'max_single_exposure')::numeric, 0)
    AND (p_reserve_pct IS NULL OR p_reserve_pct >= coalesce((rk ->> 'reserve_pct')::numeric, 0));
  RETURN jsonb_build_object('enforced', true, 'allowed', ok, 'appetite', rk ->> 'appetite',
    'max_single_exposure', (rk ->> 'max_single_exposure')::numeric, 'reserve_pct', (rk ->> 'reserve_pct')::numeric,
    'reserve_release_requires', rk ->> 'reserve_release_requires',
    'reason_code', CASE WHEN ok THEN 'within_appetite' ELSE 'above_appetite' END);
END
$$;



-- BEHAVIORAL PMO TYPE (P0 point 7): the type actually decides. pmo_can_approve is the one door a
-- decision surface asks (routing by type + the financial delegation matrix); pmo_compliance_check /
-- pmo_compliance_require enforce the mandatory compliance of controlling/directive/strategic (supportive
-- is advisory); pmo_delegation_matrix is the bilingual role x band matrix; pmo_type_save_all saves the
-- type and the governance limits in ONE call/transaction (limits validated first, so a bad limits
-- document leaves the type untouched, and any later failure rolls both back). Compliance settings live
-- in pmo.governance_limits.compliance (enabled + required_checks), OFF by default.
CREATE OR REPLACE FUNCTION pmo_type_current() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN v IS NOT NULL AND jsonb_typeof(v) = 'string' AND (v #>> '{}') IN ('supportive','controlling','directive','strategic')
              THEN v #>> '{}' ELSE 'controlling' END
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'pmo.type') AS v) s
$$;

CREATE OR REPLACE FUNCTION pmo_approver_role(p_type text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE p_type WHEN 'supportive' THEN 'programme_manager'
                     WHEN 'controlling' THEN 'pmo'
                     WHEN 'directive' THEN 'pmo'
                     WHEN 'strategic' THEN 'portfolio_board' END
$$;

CREATE OR REPLACE FUNCTION pmo_can_approve(p_actor_role text, p_amount numeric DEFAULT NULL, p_currency text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t text := public.pmo_type_current();
  gov jsonb := public.pmo_governance(t);
  roles text[] := ARRAY['project_manager','programme_manager','pmo','portfolio_board'];
  route_role text := public.pmo_approver_role(t);
  actor_rank int; route_rank int; routing_ok boolean; deleg jsonb; required text; can boolean; reason text;
BEGIN
  IF p_actor_role IS NULL OR NOT (p_actor_role = ANY (roles) OR p_actor_role = 'system_admin') THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', gov ->> 'approval_routing', 'actor_role', p_actor_role,
      'can_approve', false, 'required_role', route_role, 'compliance_mandatory', (gov ->> 'compliance_mandatory')::boolean,
      'direct_management', (gov ->> 'direct_management')::boolean, 'reason_code', 'unknown_role');
  END IF;
  actor_rank := CASE WHEN p_actor_role = 'system_admin' THEN 99 ELSE array_position(roles, p_actor_role) END;
  route_rank := array_position(roles, route_role);
  -- Supportive: the project approves (project or programme manager). Every other type: the routed
  -- body or a higher one. A System Admin is always admitted and reported as the fallback.
  routing_ok := actor_rank >= route_rank;
  deleg := CASE WHEN p_amount IS NULL THEN jsonb_build_object('enforced', false, 'allowed', true, 'reason_code', 'no_amount')
                ELSE public.pmo_delegation_check(CASE WHEN p_actor_role = 'system_admin' THEN 'portfolio_board' ELSE p_actor_role END,
                                                   p_amount, p_currency) END;
  required := route_role;
  IF (deleg ->> 'required_role') IS NOT NULL
     AND array_position(roles, deleg ->> 'required_role') > route_rank THEN
    required := deleg ->> 'required_role';
  END IF;
  can := routing_ok AND coalesce((deleg ->> 'allowed')::boolean, false);
  reason := CASE WHEN NOT routing_ok THEN 'routing' WHEN NOT coalesce((deleg ->> 'allowed')::boolean, false)
                 THEN coalesce(deleg ->> 'reason_code', 'delegation') ELSE 'ok' END;
  RETURN jsonb_build_object('type', t, 'approval_routing', gov ->> 'approval_routing', 'actor_role', p_actor_role,
    'can_approve', can, 'required_role', required,
    'compliance_mandatory', (gov ->> 'compliance_mandatory')::boolean,
    'direct_management', (gov ->> 'direct_management')::boolean,
    'fallback_used', p_actor_role = 'system_admin',
    'second_approver_required', coalesce((deleg ->> 'second_approver_required')::boolean, false),
    'delegation', deleg, 'reason_code', reason);
END
$$;

CREATE OR REPLACE FUNCTION pmo_compliance_check(p_checks jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t text := public.pmo_type_current();
  gov jsonb := public.pmo_governance(t);
  mandatory boolean := (gov ->> 'compliance_mandatory')::boolean;
  cfg jsonb := public.pmo_governance_limits_cfg();
  comp jsonb := coalesce(cfg -> 'compliance', '{"enabled":false,"required_checks":[]}'::jsonb);
  checks jsonb := CASE WHEN jsonb_typeof(p_checks) = 'array' THEN p_checks ELSE '[]'::jsonb END;
  failed text[] := '{}'; code text;
BEGIN
  -- Configured required checks (only while the compliance settings are enabled) must be present and passed.
  IF coalesce((comp ->> 'enabled')::boolean, false) THEN
    FOR code IN SELECT jsonb_array_elements_text(coalesce(comp -> 'required_checks', '[]'::jsonb)) LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(checks) c
                      WHERE c ->> 'code' = code AND coalesce((c ->> 'passed')::boolean, false)) THEN
        failed := failed || code;
      END IF;
    END LOOP;
  END IF;
  -- Any supplied check that failed is reported; it blocks only when compliance is mandatory.
  SELECT failed || coalesce(array_agg(DISTINCT c ->> 'code'), '{}') INTO failed
    FROM jsonb_array_elements(checks) c
   WHERE NOT coalesce((c ->> 'passed')::boolean, false) AND coalesce(c ->> 'code', '') <> ''
     AND NOT (c ->> 'code' = ANY (failed));
  RETURN jsonb_build_object('type', t, 'mandatory', mandatory,
    'settings_enabled', coalesce((comp ->> 'enabled')::boolean, false),
    'required_checks', coalesce(comp -> 'required_checks', '[]'::jsonb),
    'failed', to_jsonb(failed),
    'ok', CASE WHEN mandatory THEN coalesce(array_length(failed, 1), 0) = 0 ELSE true END,
    'advisory_failed', CASE WHEN mandatory THEN '[]'::jsonb ELSE to_jsonb(failed) END);
END
$$;

-- The enforcement door: decision surfaces call this before recording a decision; supportive never blocks.
CREATE OR REPLACE FUNCTION pmo_compliance_require(p_checks jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb := public.pmo_compliance_check(p_checks);
BEGIN
  IF NOT (r ->> 'ok')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/compliance', 'compliance_failed',
        'Mandatory compliance checks failed: ' || coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(r -> 'failed') x), '')))));
  END IF;
  RETURN r;
END
$$;

CREATE OR REPLACE FUNCTION pmo_delegation_matrix() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_governance_limits_cfg(); fd jsonb;
BEGIN
  fd := cfg -> 'financial_delegation';
  RETURN jsonb_build_object(
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false) AND coalesce((fd ->> 'enabled')::boolean, false),
    'currency', fd ->> 'currency',
    'require_second_approver_above', fd -> 'require_second_approver_above',
    'rows', jsonb_build_array(
      jsonb_build_object('role', 'project_manager', 'name_en', 'Project manager', 'name_ar', 'مدير المشروع',
        'limit', coalesce((fd -> 'bands' ->> 'project_manager')::numeric, 0), 'approves_for_types', jsonb_build_array('supportive')),
      jsonb_build_object('role', 'programme_manager', 'name_en', 'Programme manager', 'name_ar', 'مدير البرنامج',
        'limit', coalesce((fd -> 'bands' ->> 'programme_manager')::numeric, 0), 'approves_for_types', jsonb_build_array('supportive')),
      jsonb_build_object('role', 'pmo', 'name_en', 'PMO office', 'name_ar', 'مكتب إدارة المشاريع',
        'limit', coalesce((fd -> 'bands' ->> 'pmo')::numeric, 0), 'approves_for_types', jsonb_build_array('controlling', 'directive')),
      jsonb_build_object('role', 'portfolio_board', 'name_en', 'Portfolio board', 'name_ar', 'مجلس المحفظة',
        'limit', coalesce((fd -> 'bands' ->> 'portfolio_board')::numeric, 0), 'approves_for_types', jsonb_build_array('strategic'))));
END
$$;

CREATE OR REPLACE FUNCTION pmo_type_behavior_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('type', public.pmo_type_current(),
    'governance', public.pmo_governance(public.pmo_type_current()),
    'approver_role', public.pmo_approver_role(public.pmo_type_current()),
    'delegation_matrix', public.pmo_delegation_matrix(),
    'compliance', public.pmo_compliance_check('[]'::jsonb))
$$;

-- Atomic save: type + governance limits in one call. The limits document is validated and saved first
-- inside this same transaction; if it is refused the type is untouched, and if the type save then
-- fails the limits write (and both audit rows) roll back with it. One reason, audited by both doors.
CREATE OR REPLACE FUNCTION pmo_type_save_all(p_type text, p_limits jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE saved_limits jsonb; saved_type jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_governance(btrim(coalesce(p_type, '')));
  IF p_limits IS NOT NULL THEN
    saved_limits := public.admin_save_pmo_governance_limits(p_limits, p_reason, p_version);
  END IF;
  saved_type := public.pmo_type_set(p_type, p_reason);
  RETURN saved_type || CASE WHEN saved_limits IS NULL THEN '{}'::jsonb
                            ELSE jsonb_build_object('governance_limits', saved_limits) END;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_governance(text)', 'pmo_types_all()', 'pmo_type_get()', 'pmo_type_set(text,text)', 'pmo_governance_limits_defaults()', 'pmo_governance_limits_json()', 'pmo_governance_limits_cfg()', 'admin_save_pmo_governance_limits(jsonb,text,integer)', 'pmo_delegation_check(text,numeric,text)', 'pmo_tolerance_check(text,numeric)', 'pmo_risk_check(numeric,numeric)', 'pmo_type_current()', 'pmo_approver_role(text)', 'pmo_can_approve(text,numeric,text)', 'pmo_compliance_check(jsonb)', 'pmo_compliance_require(jsonb)', 'pmo_delegation_matrix()', 'pmo_type_behavior_json()', 'pmo_type_save_all(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_governance(text)', 'pmo_types_all()', 'pmo_type_get()', 'pmo_type_set(text,text)', 'pmo_governance_limits_json()', 'admin_save_pmo_governance_limits(jsonb,text,integer)', 'pmo_delegation_check(text,numeric,text)', 'pmo_tolerance_check(text,numeric)', 'pmo_risk_check(numeric,numeric)', 'pmo_type_current()', 'pmo_approver_role(text)', 'pmo_can_approve(text,numeric,text)', 'pmo_compliance_check(jsonb)', 'pmo_compliance_require(jsonb)', 'pmo_delegation_matrix()', 'pmo_type_behavior_json()', 'pmo_type_save_all(text,jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
