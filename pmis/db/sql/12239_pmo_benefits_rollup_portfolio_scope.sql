-- ---------------------------------------------------------------------------------------------------------------------
-- 12239_pmo_benefits_rollup_portfolio_scope: scope the benefits rollup to its portfolio (and goal).
-- Mirror: db/sql/12239_pmo_benefits_rollup_portfolio_scope.sql (kept identical to
-- prisma/migrations/12239_pmo_benefits_rollup_portfolio_scope/migration.sql).
--
-- WHY. pmo_benefits_rollup_compute (9699) echoes p_portfolio but sums every current
-- benefits_realization record in the register, whatever portfolio_code it carries, and
-- ignores p_goal entirely. A benefit realised for one portfolio therefore inflates the
-- rollup (and the executive portal reading) of every other portfolio: benefit realization
-- does not return to its own portfolio. This migration replaces the function with the
-- scoped reading: when a portfolio is named, only benefits whose portfolio_code is that
-- portfolio's code count; when a goal is named, only benefits linked to that goal through
-- pmo_benefit_goal_links count. No portfolio and no goal keeps the whole-register reading.
-- The basis and the unavailable-until-register behaviour are unchanged.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.pmo_benefits_rollup_compute(p_portfolio uuid, p_goal uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE realized numeric; target numeric; pf_code text;
BEGIN
  -- Computed read-only over the #3864 benefits register (register_records under the
  -- benefits_realization key, fields realized_value/target_value); stores nothing. While the
  -- register definition is absent the basis says so and no total is invented. A named
  -- portfolio scopes the sums to benefits carrying that portfolio's code, and a named goal
  -- scopes them to benefits linked to the goal; neither named reads the whole register.
  IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'benefits_realization') THEN
    IF p_portfolio IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL THEN
      SELECT code INTO pf_code FROM public.pmo_portfolios WHERE id = p_portfolio;
    END IF;
    SELECT coalesce(sum(CASE WHEN (r.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                             THEN (r.data ->> 'realized_value')::numeric ELSE 0 END), 0),
           coalesce(sum(CASE WHEN (r.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                             THEN (r.data ->> 'target_value')::numeric ELSE 0 END), 0)
      INTO realized, target
      FROM public.register_records r
     WHERE r.register_key = 'benefits_realization' AND r.is_current AND r.state <> 'voided'
       AND (p_portfolio IS NULL OR (pf_code IS NOT NULL AND r.data ->> 'portfolio_code' = pf_code))
       AND (p_goal IS NULL OR EXISTS (
              SELECT 1 FROM public.pmo_benefit_goal_links l
               WHERE l.goal_id = p_goal AND l.benefit_id IN (r.entity_id, r.id)));
  END IF;
  RETURN jsonb_build_object('id',NULL,'portfolio_id',p_portfolio,'goal_id',p_goal,'realized_total',realized,
    'target_total',target,'variance',CASE WHEN realized IS NULL OR target IS NULL THEN NULL ELSE realized-target END,
    'basis',CASE WHEN realized IS NULL THEN 'unavailable_until_brm_3864' ELSE 'benefit_registers_3864' END,'computed_at',now());
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.pmo_benefits_rollup_compute(uuid,uuid,text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_benefits_rollup_compute(uuid,uuid,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_benefits_rollup_compute(uuid,uuid,text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_benefits_rollup_compute(uuid,uuid,text) TO pmis_app';
  END IF;
END $$;
