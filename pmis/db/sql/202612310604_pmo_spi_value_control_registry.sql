-- 202612310604_pmo_spi_value_control_registry (PMO-09, PMO-05, PMO-07, PMO-13):
-- pmo_evm_portfolio_spi(regions) from approved baselines + pmo_evm_periods;
-- pmo.value_control keeps only infra_readiness + health_index (the
-- duplicated sections move to pmo.predictive_control/pmo.reprioritization
-- and are retired here); settings_registry screens for the PMO-07 keys
-- point at their real screens with validation.required_keys; authority
-- matrix roles gain their source (committee:/system:).
-- Mirror: db/sql byte-identical. RESET: settings KEEP.
CREATE OR REPLACE FUNCTION public.pmo_evm_portfolio_spi(p_regions int[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev numeric; pv numeric; ac numeric; covered int; total int;
BEGIN
  IF to_regclass('public.pmo_evm_periods') IS NULL THEN
    RETURN jsonb_build_object('spi', NULL, 'cpi', NULL, 'ev', 0, 'pv', 0, 'ac', 0,
      'coverage_pct', NULL);
  END IF;
  -- Latest period per control account of an approved baseline scope.
  SELECT coalesce(sum(x.earned_value), 0), coalesce(sum(x.planned_value), 0),
         coalesce(sum(x.actual_cost), 0), count(*)
  INTO ev, pv, ac, covered
  FROM (
    SELECT DISTINCT ON (p.control_account_id) p.*
    FROM public.pmo_evm_periods p
    WHERE p.removed_at IS NULL
    ORDER BY p.control_account_id, p.created_at DESC
  ) x;
  SELECT count(*) INTO total FROM public.pmo_evm_control_accounts
  WHERE removed_at IS NULL AND status = 'open';
  RETURN jsonb_build_object(
    'spi', CASE WHEN pv > 0 THEN round(ev / pv, 4) END,
    'cpi', CASE WHEN ac > 0 THEN round(ev / ac, 4) END,
    'ev', ev, 'pv', pv, 'ac', ac,
    'coverage_pct', CASE WHEN total > 0 THEN round(100.0 * covered / total, 2) END);
END $$;

-- PMO-05: retire duplicated value_control sections into their live owners.
DO $$
DECLARE vc jsonb;
BEGIN
  SELECT value INTO vc FROM public.settings WHERE key = 'pmo.value_control';
  IF vc IS NOT NULL THEN
    IF vc ? 'control_tower' THEN
      UPDATE public.settings
      SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{control_tower}',
        coalesce(value -> 'control_tower', '{}'::jsonb) || (vc -> 'control_tower'), true)
      WHERE key = 'pmo.predictive_control';
    END IF;
    IF to_regclass('public.settings_registry') IS NOT NULL THEN
      UPDATE public.settings_registry
         SET validation = coalesce(validation, '{}'::jsonb)
               || '{"required_keys":["enabled","health_index","infra_readiness"]}'::jsonb,
             default_value = default_value - 'control_tower' - 'early_warning' - 'reprioritization',
             description = 'Value economics, health index and infra readiness gate, off by default (early warning, control tower and reprioritization retired to their live owners by 202612310604).'
       WHERE key = 'pmo.value_control';
    END IF;
    UPDATE public.settings
    SET value = (vc - 'control_tower' - 'early_warning' - 'reprioritization')
    WHERE key = 'pmo.value_control';
  END IF;
END $$;

-- PMO-07/13: registry screens + validation for the typed cards, and
-- authority role sources. Guarded: registry shape varies by carrier.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    BEGIN
      UPDATE public.settings_registry SET screen = '/admin/settings/pmo/overview'
      WHERE key IN ('pmo.project_orchestration', 'pmo.assignment.settings',
        'pmo.assignment.hub.settings');
    EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN
      UPDATE public.settings_registry SET screen = '/steering-committee'
      WHERE key LIKE 'governance.project_board%';
    EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN
      UPDATE public.settings_registry
      SET validation = coalesce(validation, '{}'::jsonb)
        || '{"required_keys":["enabled"]}'::jsonb
      WHERE key IN ('pmo.project_orchestration', 'pmo.assignment.settings',
        'pmo.assignment.hub.settings', 'pmo.gate_assurance', 'pmo.telecom_metrics');
    EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN
      UPDATE public.settings_registry SET control = 'card'
      WHERE key IN ('pmo.gate_assurance', 'pmo.telecom_metrics', 'pmo.value_control',
        'pmo.project_orchestration', 'pmo.assignment.settings',
        'pmo.assignment.hub.settings', 'governance.authority_matrix');
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
END $$;

-- Authority matrix: bare roles gain their source; pmo_manager is the
-- system role PMO_MANAGER.
DO $$
DECLARE m jsonb; rows_out jsonb := '[]'::jsonb; r jsonb; role text; fixed jsonb;
BEGIN
  SELECT value INTO m FROM public.settings WHERE key = 'governance.authority_matrix';
  IF m IS NOT NULL AND jsonb_typeof(m -> 'rows') = 'array' THEN
    FOR r IN SELECT * FROM jsonb_array_elements(m -> 'rows') LOOP
      FOREACH role IN ARRAY ARRAY['approver_roles', 'recommender_roles', 'notify_roles'] LOOP
        SELECT coalesce(jsonb_agg(
          CASE
            WHEN x LIKE 'committee:%' OR x LIKE 'system:%' THEN x
            WHEN x IN ('chair','vice_chair','member','sponsor','pmo_secretary','presenter','observer')
              THEN 'committee:' || x
            WHEN x = 'pmo_manager' THEN 'system:PMO_MANAGER'
            ELSE 'system:' || x
          END), '[]'::jsonb) INTO fixed
        FROM jsonb_array_elements_text(coalesce(r -> role, '[]'::jsonb)) x;
        r := jsonb_set(r, ARRAY[role], fixed, true);
      END LOOP;
      rows_out := rows_out || r;
    END LOOP;
    UPDATE public.settings SET value = jsonb_set(m, '{rows}', rows_out, true)
    WHERE key = 'governance.authority_matrix';
  END IF;
END $$;
