-- 1238: the custody balances of the finance controls (GR-7) through a definer function.
--
-- WHY. fin_amounts_visible() and fin_balance() are definer-only helpers (pmis_app cannot call them, see 0406). The custody report called them from the application role
-- and failed with "permission denied for function". This function does the same sum inside, the way finance_hub_advances does: the region scope is read from the caller's own
-- financial_advances view right, and an amount is counted only when the register's own amounts rule shows it to the caller. Read only, additive, safe to run twice. No table,
-- no permission change: nothing is widened.
CREATE OR REPLACE FUNCTION finance_custody_balances() RETURNS TABLE (custodian_user_id text, balance numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'finance custody: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN; END IF;
  RETURN QUERY
  SELECT r.data ->> 'custodian_user_id', sum(public.fin_balance(r.entity_id))
  FROM public.register_records r
  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND (regs IS NULL OR r.is_global OR r.region_id = ANY(regs))
    AND nullif(r.data ->> 'custodian_user_id', '') IS NOT NULL
    AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND public.fin_amounts_visible(r.id, 'advance', r.data)
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  GROUP BY 1;
END $$;

DO $$
BEGIN
  ALTER FUNCTION finance_custody_balances() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION finance_custody_balances() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION finance_custody_balances() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION finance_custody_balances() TO pmis_app; END IF;
END $$;
