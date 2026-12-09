-- 3360_delivery_computed (G-12, contract 0.15.3360): the delivery confirmation of a site computed from the posted DN movements,
-- beside the typed delivery fields of the register. Mirror: db/sql/3360_delivery_computed.sql (kept identical).
--
-- WHAT THIS ADDS (additive; no table, column, policy, role or permission key).
--   One read function mat_delivery_computed(p_site): per warehouse item that has any posted movement or as-built quantity at the
--   site (the row set of mat_recon_computed, 3300, which it calls — reuse, no re-computation):
--     delivered   = the posted issue (DN) lines to the site (the issued figure of mat_recon_computed);
--     dn_count    = how many distinct posted DN documents delivered the item to the site;
--     dn_last     = the posting date of the latest such DN;
--     dn_refs     = the document numbers of those DNs (the register record doc_no, else the document id);
--     supplied    = the posted receipts into the warehouse (the supplied figure of mat_recon_computed: the stock the site draws on).
--   It rides the same switch (warehouse.reconciliation, computed ON by default) and follows the caller's own warehouse view like
--   3300: a warehouse the caller cannot see gives no rows. Nothing is written. The typed confirmation (received, shortage, damage,
--   carrier, proof) stays on the register record; a typed value over the computed figure is logged with a reason through the
--   existing door mat_recon_override_log (3300).
-- Function rules as 0130: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owner pmis_definer.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION mat_delivery_computed(p_site uuid) RETURNS TABLE (item_id uuid, code text, name_en text, unit text, delivered numeric, dn_count bigint, dn_last date, dn_refs text[], supplied numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fw int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (public.mat_recon_cfg() ->> 'computed') <> 'true' THEN RETURN; END IF;
  fw := public.wf_actor_regions('warehouse', 'view');
  RETURN QUERY
  WITH dn AS (
    SELECT li.item_id AS iid,
      count(DISTINCT m.entity_id) AS docs,
      max(m.posted_at)::date AS last_date,
      array_agg(DISTINCT nullif(r.data ->> 'doc_no', '') ORDER BY nullif(r.data ->> 'doc_no', '')) FILTER (WHERE nullif(r.data ->> 'doc_no', '') IS NOT NULL) AS refs
    FROM public.wh_movement_lines li
    JOIN public.wh_movements m ON m.id = li.movement_id
    LEFT JOIN public.register_records r ON r.entity_id = m.entity_id AND r.is_current
    WHERE m.status = 'posted' AND m.kind = 'issue' AND m.site_id = p_site
      AND (fw IS NULL OR cardinality(fw) > 0) AND (fw IS NULL OR m.is_global OR m.region_id = ANY (fw))
    GROUP BY li.item_id
  )
  SELECT c.item_id, c.code, c.name_en, c.unit, c.issued, coalesce(dn.docs, 0), dn.last_date, coalesce(dn.refs, ARRAY[]::text[]), c.supplied
  FROM public.mat_recon_computed(p_site) c
  LEFT JOIN dn ON dn.iid = c.item_id
  ORDER BY c.code;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mat_delivery_computed(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mat_delivery_computed(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mat_delivery_applied', 'warehouse', NULL,
        jsonb_build_object('read', 'mat_delivery_computed', 'switch', 'warehouse.reconciliation'),
        'Delivery confirmation computed from the posted DN movements (migration 3360).');
