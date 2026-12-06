-- 1598_wh_vendor_line (WH-10, vendor line of the draft purchase request; contract 0.15.1598): the low-stock alert with the prefilled purchase request can also name
-- the preferred supplier of the item in the remark.
-- Mirror: db/sql/1598_wh_vendor_line.sql (kept identical).
--   stock_below_reorder takes one more optional boolean param, vendor_line (default false = nothing changes). When true and draft_pr is true, the remark of the
--   prefilled Procurement form ends with ", preferred supplier <name>" if the item has an active preferred supplier (warehouse_item_suppliers, 1541). No preferred
--   supplier, no text. The link is only a form: nothing is created until a person who may create Procurement records submits it.
--   alert_rule_params_errs() and alert_rules_run() are patched in place and idempotently (an anchor check raises when the text is missing). No table, no new
--   function, no grant. Needs 0631 (draft_pr) and 1541 (suppliers per item, #1612).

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

-- 2. the remark of the prefilled request names the preferred supplier
DO $m$
DECLARE def text;
  old text := $a$coalesce(', suggested quantity ' || c.reorder_qty::text, '')$a$;
  new text := $a$coalesce(', suggested quantity ' || c.reorder_qty::text, '') || CASE WHEN coalesce(r.params ->> 'vendor_line', 'false') = 'true' THEN coalesce(', preferred supplier ' || (SELECT e.name FROM public.warehouse_item_suppliers ws JOIN public.external_parties e ON e.id = ws.supplier_party_id WHERE ws.item_id = c.id AND ws.is_preferred AND e.is_active LIMIT 1), '') ELSE '' END$a$;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('vendor_line' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the suggested quantity anchor was not found (0631 is needed)'; END IF;
    EXECUTE replace(def, old, new);
  END IF;
END $m$;
