-- 6010 (spec: docs/plans/specs/k2b-company-status-orders.md): company order totals for the Company page Orders tab.
-- Additive only: one read function. No permission, role, grant or default change.
--   * company_orders_json(party): po_value summed per order status and currency over the party's approved, current procurement records.

CREATE OR REPLACE FUNCTION company_orders_json(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nm text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  SELECT p.name INTO nm FROM public.external_parties p WHERE p.id = p_party;
  IF nm IS NULL THEN RETURN NULL; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('status', s.st, 'currency', s.cur, 'total', s.total) ORDER BY s.st, s.cur) FROM (
    SELECT coalesce(nullif(r.data ->> 'order_status', ''), '(none)') AS st,
           nullif(r.data ->> 'po_currency', '') AS cur,
           sum((nullif(r.data ->> 'po_value', ''))::numeric) AS total
    FROM public.register_records r
    WHERE r.register_key = 'procurement' AND r.external_party_id = p_party AND r.state = 'approved' AND r.is_current
      AND nullif(r.data ->> 'po_value', '') IS NOT NULL
    GROUP BY 1, 2) s), '[]'::jsonb);
END $$;

DO $$ BEGIN
  ALTER FUNCTION company_orders_json(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION company_orders_json(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_orders_json(uuid) TO pmis_app;
  END IF;
END $$;
