-- Wire or remove the dead register rules keys (records review 2026-12-05, gaps G-C3 and G-C5; docs/plans/2026-12-05-rules-keys-wiring.md).
-- G-C3: register_definitions.rules keys counts_as_purchase_request (gecol, hlc) and purchase_request_in (hlc) were seeded (018:246-247,
--       041:54) but nothing read them, so the seeds misled. v_purchase_requests (018:1269, replaced by 041:568-585) is the live
--       purchase-request logic; this wires the view to the keys: the gecol and hlc branches each count only while that register's
--       rules.counts_as_purchase_request is true. Seeded state: gecol true (branch unchanged), hlc false + purchase_request_in
--       "procurement" (041:54) - so the legacy `hlc` branch, which listed `hlc` register requests until the site had a scope-'HLC' procurement
--       order, drops out: `hlc` register purchase requests live in procurement per the seeded rule. The keys now govern, so flipping them in
--       SQL changes the view without a migration.
-- G-C5: daily_plan rules matrix_only / l1 / l2 (148:114) are descriptive metadata with zero readers anywhere (grep apps/api,
--       apps/web, db/sql; master_export on the same row IS read, 075:153, and stays). Truly dead, so removed.
-- Mirror: apps/api/prisma/migrations/4202_rules_keys_wiring/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- G-C3: the view consults the rules keys (same columns as 041:568-585).
CREATE OR REPLACE VIEW v_purchase_requests WITH (security_invoker = true) AS
  SELECT 'procurement'::text AS register_key, p.id AS record_id, p.site_id, p.region_id, p.scope, p.pr_no AS request_no, p.pr_date AS request_date
  FROM procurement_records p
  WHERE p.pr_no IS NOT NULL OR p.pr_date IS NOT NULL
  UNION ALL
  SELECT 'gecol'::text, g.id, g.site_id, g.region_id, 'GECOL'::text, g.pr_no, g.request_date
  FROM gecol_records g
  WHERE (g.pr_no IS NOT NULL OR g.request_date IS NOT NULL)
    AND coalesce((SELECT (d.rules ->> 'counts_as_purchase_request')::boolean FROM register_definitions d WHERE d.register_key = 'gecol'), false)
  UNION ALL
  SELECT 'hlc'::text, h.id, h.site_id, h.region_id, 'HLC'::text, h.request_no, h.request_date
  FROM hlc_records h
  WHERE (h.request_no IS NOT NULL OR h.request_date IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM procurement_records p WHERE p.site_id = h.site_id AND p.scope = 'HLC')
    AND coalesce((SELECT (d.rules ->> 'counts_as_purchase_request')::boolean FROM register_definitions d WHERE d.register_key = 'hlc'), false);
COMMENT ON VIEW v_purchase_requests IS 'Q56: Procurement PRs, plus the `gecol` or `hlc` register request where the register rules counts_as_purchase_request say it counts (G-C3, 4202).';

-- G-C5: drop the three dead keys; master_export and every live key stay.
UPDATE register_definitions
   SET rules = rules - 'matrix_only' - 'l1' - 'l2', updated_at = now()
 WHERE register_key = 'daily_plan'
   AND (rules ? 'matrix_only' OR rules ? 'l1' OR rules ? 'l2');

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rules_keys_wired', 'settings', NULL,
        jsonb_build_object('wired', jsonb_build_array('counts_as_purchase_request', 'purchase_request_in'), 'removed', jsonb_build_array('daily_plan.matrix_only', 'daily_plan.l1', 'daily_plan.l2')),
        'G-C3/G-C5: v_purchase_requests honours counts_as_purchase_request; dead daily_plan label keys removed.');
