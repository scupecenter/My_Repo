-- 1598_wh_vendor_line (WH-10, vendor line of the draft purchase request; contract 0.15.1598): the low-stock alert with the prefilled purchase request can also name
-- the vendor of each region the item serves (the region WL vendor first, the item's preferred supplier as the fallback) in the remark.
-- Mirror: db/sql/1598_wh_vendor_line.sql (kept identical).
--   stock_below_reorder takes one more optional boolean param, vendor_line (default false = nothing changes). When true and draft_pr is true, the remark of the
--   prefilled Procurement form ends with one part per region of the item: ", <region code>: region vendor <WL vendor>" (warehouse_region_vendors, D58) when the
--   region has a vendor, else ", <region code>: preferred supplier <name>" (warehouse_item_suppliers, 1541) when the item has an active preferred supplier, else no
--   part for that region. A region is a region that holds site quantity of the item (warehouse_site_qty: the stock sits at and is dispatched to sites; the central
--   stock has no region of its own). An item with no site quantity gets the old single part ", preferred supplier <name>" when it has one. The text says which
--   source was used, so the buyer can see why a vendor was named. The link is only a form: nothing is created until a person who may create Procurement records submits it.
--   alert_rule_params_errs() and alert_rules_run() are patched in place and idempotently (an anchor check raises when the text is missing). No table, no new
--   function, no grant to the app role (the definer reads regions, warehouse_site_qty and warehouse_region_vendors). Needs 0631 (draft_pr) and 1541 (suppliers per item, #1612).

-- 1. the params check accepts vendor_line as a boolean
DO $m$
DECLARE def text;
  old text := $a$IF p_params - 'draft_pr' <> '{}'::jsonb OR (p_params ? 'draft_pr' AND jsonb_typeof(p_params -> 'draft_pr') <> 'boolean') THEN$a$;
  new text := $a$IF p_params - 'draft_pr' - 'vendor_line' <> '{}'::jsonb OR (p_params ? 'draft_pr' AND jsonb_typeof(p_params -> 'draft_pr') <> 'boolean') OR (p_params ? 'vendor_line' AND jsonb_typeof(p_params -> 'vendor_line') <> 'boolean') THEN$a$;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('vendor_line' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the draft_pr anchor was not found (0631 is needed)'; END IF;
    EXECUTE replace(def, old, new);
  END IF;
END $m$;

-- 2. the remark of the prefilled request names the vendor per region
DO $m$
DECLARE def text;
  old text := $a$coalesce(', suggested quantity ' || c.reorder_qty::text, '')$a$;
  new text := $a$coalesce(', suggested quantity ' || c.reorder_qty::text, '') || CASE WHEN coalesce(r.params ->> 'vendor_line', 'false') = 'true' THEN coalesce((SELECT string_agg(', ' || t.txt, '' ORDER BY t.rid) FROM (SELECT g.rid, re.code || ': ' || CASE WHEN v.wl_vendor IS NOT NULL THEN 'region vendor ' || v.wl_vendor ELSE 'preferred supplier ' || p.name END AS txt FROM (SELECT DISTINCT q.region_id AS rid FROM public.warehouse_site_qty q WHERE q.item_id = c.id AND q.region_id IS NOT NULL) g JOIN public.regions re ON re.id = g.rid LEFT JOIN public.warehouse_region_vendors v ON v.region_id = g.rid LEFT JOIN LATERAL (SELECT e.name FROM public.warehouse_item_suppliers ws JOIN public.external_parties e ON e.id = ws.supplier_party_id WHERE ws.item_id = c.id AND ws.is_preferred AND e.is_active LIMIT 1) p ON true WHERE v.wl_vendor IS NOT NULL OR p.name IS NOT NULL) t), coalesce(', preferred supplier ' || (SELECT e.name FROM public.warehouse_item_suppliers ws JOIN public.external_parties e ON e.id = ws.supplier_party_id WHERE ws.item_id = c.id AND ws.is_preferred AND e.is_active LIMIT 1), '')) ELSE '' END$a$;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('vendor_line' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the suggested quantity anchor was not found (0631 is needed)'; END IF;
    EXECUTE replace(def, old, new);
  END IF;
END $m$;

-- The definer reads the three tables of the remark (it owns the alert run); nothing is granted to the app role.
GRANT SELECT ON public.regions, public.warehouse_site_qty, public.warehouse_region_vendors TO pmis_definer;
