-- 0816_finance_hub_outstanding: the outstanding-advances money tile of the Finance hub (B4, owner approval 2026-11-26).
-- Mirror: db/sql/816_finance_hub_outstanding.sql (kept identical to prisma/migrations/0816_finance_hub_outstanding/migration.sql).
--
--   Additive and read only. finance_hub_outstanding() returns one row per custodian and site with open (unsettled) advances: the count of open
--   advances and the money still in the field (fin_balance of each). The counted rows are exactly the rows the register screen would show the
--   caller (the register's own module and region visibility through wf_actor_regions, the latest version only); the amount follows
--   fin_amounts_visible(), the rule the register itself applies: it covers only the advances whose amounts the caller may see and is null when
--   there is no such advance in the row, so the tile never leaks an amount. The Finance hub setting section (Settings > Screens > Finance hub)
--   gains the widget key 'outstanding' (seeded on); a stored value without it takes the seed. No table, no permission, nothing public.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION finance_hub_outstanding()
RETURNS TABLE (custodian_user_id uuid, custodian_name text, site_id uuid, site_code text, site_name text, site_name_ar text, open_count bigint, open_amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'finance hub: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN; END IF;
  RETURN QUERY
  SELECT nullif(r.data ->> 'custodian_user_id', '')::uuid,
         (SELECT u.display_name FROM public.users u WHERE u.id = nullif(r.data ->> 'custodian_user_id', '')::uuid),
         r.site_id,
         s.site_code,
         s.name,
         s.name_ar,
         count(*),
         sum(public.fin_balance(r.entity_id)) FILTER (WHERE public.fin_amounts_visible(r.id, 'advance', r.data))
  FROM public.register_records r
  LEFT JOIN public.sites s ON s.id = r.site_id
  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance'
    AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND (regs IS NULL OR r.is_global OR r.region_id = ANY(regs))
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  GROUP BY 1, 2, 3, 4, 5, 6
  ORDER BY count(*) DESC, 2, 4;
END $$;

-- The widget key 'outstanding' of the finance_hub section of ui.features. ui_features_seed() and ui_features_validate() are patched in place and
-- idempotently (never a whole redefinition), so sections and keys added by other migrations stay.
DO $$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('finance_hub' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no finance_hub section to patch (0406 first)'; END IF;
  IF position('"outstanding"' IN src) = 0 THEN
    IF position('"quick_links": true, "templates": true' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_seed() finance_hub widgets not in the expected shape'; END IF;
    EXECUTE replace(src, '"quick_links": true, "templates": true', '"quick_links": true, "templates": true, "outstanding": true');
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('finance_hub' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no finance_hub section to patch (0406 first)'; END IF;
  IF position('''outstanding''' IN src) = 0 THEN
    IF position('''advances'', ''invoices'', ''quick_links'', ''templates''' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate() finance_hub widget list not in the expected shape'; END IF;
    EXECUTE replace(src, '''advances'', ''invoices'', ''quick_links'', ''templates''', '''advances'', ''invoices'', ''quick_links'', ''templates'', ''outstanding''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('finance_hub_outstanding_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'widget outstanding added to the finance_hub section of ui.features', 'function', 'finance_hub_outstanding()'),
        'Outstanding-advances money tile of the Finance hub (migration 0816, contract 0.15.802).');

ALTER FUNCTION finance_hub_outstanding() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION finance_hub_outstanding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_hub_outstanding() TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION finance_hub_outstanding() TO pmis_app; END IF;
END $$;
