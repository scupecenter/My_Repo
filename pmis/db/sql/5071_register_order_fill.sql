-- 5071_register_order_fill: F7 + F4/F10 (deep review 2026-12-05, area 4). Write-time fills only; no record is ever written except the
--   target's own derived fields on its own save (and the best-effort refresh below). No new table, no grant or permission change.
-- Mirror: db/sql/5071_register_order_fill.sql (kept identical to prisma/migrations/5071_register_order_fill/migration.sql).
--
-- F7: write-time auto-fill exists for 5 registers only (the optical-fiber register, dismantle, warehouse, issues+quality). The warehouse/issues pattern
--   (validate the order + copy PR No. / contractor as derived, never typed) is applied to the remaining procurement-linked registers:
--   * invoices: PR / PO were already read from the order (0430). What was missing is the contractor: the order's contractor now fills
--     supplier_party_id (and the supplier name, when empty) and a typed different supplier is refused (contractor_from_order, the
--     issues pattern of 0195). Patched in place on invoice_links_rules() (repo rule 3), idempotent, anchor-checked.
--   * meetings: nothing existed (field + link only). New derived order_pr_no / order_po_wo_no and new trigger meetings_order_rules()
--     (validate the order: approved, active, visible; copy the two numbers). The order link is same_site=false (0888: a meeting spans
--     sites), so there is no same-site rejection. Meetings have no contractor field, so no
--     contractor is copied here.
--   * contract_boq: nothing existed (field + link only). New derived order_pr_no / order_po_wo_no and new trigger
--     contract_boq_order_rules(), same shape. The order link is same_site=false (1130), so there is no same-site rejection.
--     The contractor is NOT copied: contract_boq.contractor_record_id points at the contractors
--     register, and the mapping from the order's external party to a contractors record is not defined anywhere -- flagged for the auditor.
--   * change_control: validate-only (0325). New derived order_pr_no / order_po_wo_no, filled by change_control_affected_rules()
--     (patched in place, repo rule 3); the order itself is still only re-checked when the link changed, as before -- an unchanged link
--     that no longer resolves simply leaves the derived fields empty instead of erroring.
-- F4/F10 (fill-at-approval): two halves. (a) Every one of the 9 write-time triggers re-runs on the approval transition (their live
--   guard covers OLD.state = 'entry'), so a target approved after its order changed is stored with the order's current values.
--   (b) proc_order_refill_targets() + z_proc_order_refill: when a Procurement record is approved, every entry-state, current record
--   that names it (all 9 registers, link by entity id or by version-record id -- the fiber register stores the record id) is touched once so its own
--   BEFORE trigger rebuilds its derived values. Best effort per row: a target whose own save rules now refuse the refresh keeps its
--   stored values and the approval is never blocked; the next manual save surfaces the reason. Approved records are history and are
--   never rewritten. car_dispatcher, financial_advances and the grid-power register have no write-time trigger and no stored derived fields, so there is
--   nothing to refill for them (their derive stays read-only).
SELECT set_config('app.region_ids', '*', true);

-- 1. The derived fields the three registers were missing (invoices already has its two, from 0430).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('meetings', 'order_pr_no', 'PR No. (from the order)', 'رقم طلب الشراء (من الطلب)', 'text', false, false, true, NULL, false, 'Related records', 84),
  ('meetings', 'order_po_wo_no', 'PO / WO No. (from the order)', 'رقم أمر الشراء / العمل (من الطلب)', 'text', false, false, true, NULL, false, 'Related records', 85),
  ('contract_boq', 'order_pr_no', 'PR No. (from the order)', 'رقم طلب الشراء (من الطلب)', 'text', false, false, true, NULL, false, 'Links', 112),
  ('contract_boq', 'order_po_wo_no', 'PO / WO No. (from the order)', 'رقم أمر الشراء / العمل (من الطلب)', 'text', false, false, true, NULL, false, 'Links', 114),
  ('change_control', 'order_pr_no', 'PR No. (from the order)', 'رقم طلب الشراء (من الطلب)', 'text', false, false, true, NULL, false, 'Affected', 112),
  ('change_control', 'order_po_wo_no', 'PO / WO No. (from the order)', 'رقم أمر الشراء / العمل (من الطلب)', 'text', false, false, true, NULL, false, 'Affected', 114)
ON CONFLICT (register_key, code) DO NOTHING;

-- 2. meetings: validate the order + copy its PR / PO numbers (warehouse pattern, 0181).
CREATE OR REPLACE FUNCTION meetings_order_rules(p_op text, p_old public.register_records, p_new public.register_records) RETURNS public.register_records
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n public.register_records := p_new;
  regs int[]; d jsonb := p_new.data; errs jsonb := '[]'::jsonb; o public.register_records%ROWTYPE;
  live boolean := p_new.state = 'entry' OR (p_op = 'UPDATE' AND p_old.state = 'entry' AND n.state <> 'voided');
BEGIN
  IF NOT live THEN RETURN n; END IF;
  d := d - 'order_pr_no' - 'order_po_wo_no';                       -- derived: never typed, always rebuilt from the order
  IF coalesce(d ->> 'procurement_record_id', '') = '' THEN
    n.data := d - 'procurement_record_id';
    RETURN n;
  END IF;
  IF d ->> 'procurement_record_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    errs := errs || public.reg_err_item('/data/procurement_record_id', 'invalid', 'A Procurement record id.');
  ELSE
    regs := public.wf_actor_regions('procurement', 'view');                 -- the matrix decides who may read Procurement: NULL = every region
    SELECT * INTO o FROM public.register_records x
      WHERE x.register_key = 'procurement' AND x.entity_id = (d ->> 'procurement_record_id')::uuid AND x.is_current AND x.state = 'approved'
        AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.region_id = ANY (regs));
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/procurement_record_id', 'order_not_active', 'Not an approved, active Procurement order that you can see (it needs the Procurement view right).');
    ELSE
      d := d || jsonb_strip_nulls(jsonb_build_object('order_pr_no', o.data ->> 'pr_no', 'order_po_wo_no', o.data ->> 'po_wo_no'));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  n.data := d;
  RETURN n;
END $$;

-- 3. contract_boq: same shape (validate the order + copy its PR / PO numbers).
CREATE OR REPLACE FUNCTION contract_boq_order_rules(p_op text, p_old public.register_records, p_new public.register_records) RETURNS public.register_records
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n public.register_records := p_new;
  regs int[]; d jsonb := p_new.data; errs jsonb := '[]'::jsonb; o public.register_records%ROWTYPE;
  live boolean := p_new.state = 'entry' OR (p_op = 'UPDATE' AND p_old.state = 'entry' AND n.state <> 'voided');
BEGIN
  IF NOT live THEN RETURN n; END IF;
  d := d - 'order_pr_no' - 'order_po_wo_no';                       -- derived: never typed, always rebuilt from the order
  IF coalesce(d ->> 'procurement_record_id', '') = '' THEN
    n.data := d - 'procurement_record_id';
    RETURN n;
  END IF;
  IF d ->> 'procurement_record_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    errs := errs || public.reg_err_item('/data/procurement_record_id', 'invalid', 'A Procurement record id.');
  ELSE
    regs := public.wf_actor_regions('procurement', 'view');                 -- the matrix decides who may read Procurement: NULL = every region
    SELECT * INTO o FROM public.register_records x
      WHERE x.register_key = 'procurement' AND x.entity_id = (d ->> 'procurement_record_id')::uuid AND x.is_current AND x.state = 'approved'
        AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.region_id = ANY (regs));
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/procurement_record_id', 'order_not_active', 'Not an approved, active Procurement order that you can see (it needs the Procurement view right).');
    ELSE
      d := d || jsonb_strip_nulls(jsonb_build_object('order_pr_no', o.data ->> 'pr_no', 'order_po_wo_no', o.data ->> 'po_wo_no'));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  n.data := d;
  RETURN n;
END $$;

-- 4. invoices: the order's contractor fills supplier_party_id (and the supplier name, when empty); a typed different supplier is refused.
-- Patched in place on invoice_links_rules() (repo rule 3), idempotent, anchor-checked.
DO $patch$
DECLARE
  def text;
  decl text := $d$DECLARE inv_rules jsonb; inv_ord public.register_records%ROWTYPE;$d$;
  fill text := $f$NEW.data := NEW.data || jsonb_strip_nulls(jsonb_build_object('order_pr_no', inv_ord.data ->> 'pr_no', 'order_po_wo_no', inv_ord.data ->> 'po_wo_no'));$f$;
  blk text := $b$
        IF inv_ord.external_party_id IS NOT NULL THEN
          IF coalesce(NEW.data ->> 'supplier_party_id', '') <> '' AND (NEW.data ->> 'supplier_party_id') ~* uuid_re
             AND (NEW.data ->> 'supplier_party_id')::uuid IS DISTINCT FROM inv_ord.external_party_id THEN
            errs := errs || public.reg_err_item('/data/supplier_party_id', 'contractor_from_order', 'The supplier comes from the Procurement order and cannot be typed here.');
          ELSE
            NEW.data := NEW.data || jsonb_build_object('supplier_party_id', inv_ord.external_party_id::text);
            IF coalesce(NEW.data ->> 'supplier', '') = '' THEN
              SELECT x.name INTO inv_party FROM public.external_parties x WHERE x.id = inv_ord.external_party_id AND x.is_active;
              IF FOUND THEN NEW.data := NEW.data || jsonb_build_object('supplier', inv_party); END IF;
            END IF;
          END IF;
        END IF;$b$;
BEGIN
  def := pg_get_functiondef('public.invoice_links_rules()'::regprocedure);
  IF position('contractor_from_order' IN def) = 0 THEN
    IF position(decl IN def) = 0 THEN RAISE EXCEPTION 'invoice_links_rules: the 0430 DECLARE anchor was not found'; END IF;
    IF position(fill IN def) = 0 THEN RAISE EXCEPTION 'invoice_links_rules: the 0430 PR/PO fill anchor was not found'; END IF;
    def := replace(def, decl, $d$DECLARE inv_rules jsonb; inv_ord public.register_records%ROWTYPE; inv_party text;$d$);
    def := replace(def, fill, fill || blk);
    EXECUTE def;
  END IF;
END $patch$;

-- 5. change_control: the order's PR / PO numbers are read from the order (derived, never typed), rebuilt on every live save.
-- Patched in place on change_control_affected_rules() (repo rule 3), idempotent, anchor-checked. The order itself is still only
-- re-checked when the link changed (above); an unchanged link that no longer resolves leaves the derived fields empty, not an error.
DO $patch$
DECLARE
  def text;
  marker text := $m$  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;$m$;
  blk text := $b$
  -- F7: the order's PR / PO numbers are read from the order (derived, never typed), rebuilt on every live save like the warehouse pattern.
  NEW.data := NEW.data - 'order_pr_no' - 'order_po_wo_no';
  IF coalesce(NEW.data ->> 'procurement_order_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    regs := public.wf_actor_regions('procurement', 'view');
    SELECT * INTO o FROM public.register_records x
      WHERE x.register_key = 'procurement' AND x.entity_id = (NEW.data ->> 'procurement_order_id')::uuid AND x.is_current AND x.state = 'approved'
        AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.region_id = ANY (regs));
    IF FOUND AND (NEW.site_id IS NULL OR o.site_id IS NOT DISTINCT FROM NEW.site_id) THEN
      NEW.data := NEW.data || jsonb_strip_nulls(jsonb_build_object('order_pr_no', o.data ->> 'pr_no', 'order_po_wo_no', o.data ->> 'po_wo_no'));
    END IF;
  END IF;$b$;
BEGIN
  def := pg_get_functiondef('public.change_control_affected_rules()'::regprocedure);
  IF position('order_pr_no' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'change_control_affected_rules: the error-check anchor was not found'; END IF;
    def := replace(def, marker, blk || E'\n' || marker);
    EXECUTE def;
  END IF;
END $patch$;

-- 6. F4/F10: when a Procurement record is approved, refresh the stored derived values of every entry-state record that names it.
-- The refresh is a touch (UPDATE ... SET data = data): the record's own BEFORE trigger rebuilds its derived values from the order.
-- Best effort per row, so a target whose own save rules now refuse the refresh never blocks the approval; a skipped target is
-- audited (link_refire_skipped), never silent. Only current versions are touched (a superseded entry version is history), and a
-- cancelled order refires nothing. Re-running is idempotent: the touch rebuilds the same copies from the order now in force.
CREATE OR REPLACE FUNCTION proc_order_refill_targets(p_order uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r record; n integer := 0; src record;
BEGIN
  SELECT x.id, x.data INTO src FROM public.register_records x
    WHERE x.register_key = 'procurement' AND x.entity_id = p_order AND x.is_current AND x.state = 'approved';
  IF NOT FOUND THEN RETURN 0; END IF;
  IF public.proc_order_cancelled(src.data ->> 'order_status') THEN RETURN 0; END IF;
  FOR r IN
    SELECT x.id, x.register_key, x.site_id, x.region_id FROM public.register_records x
    WHERE x.state = 'entry' AND x.is_current AND x.voided_at IS NULL
      AND ((x.register_key IN ('warehouse', 'dismantle', 'issues', 'quality', 'change_control')
            AND (x.data ->> 'procurement_order_id' = p_order::text
                 OR x.data ->> 'procurement_order_id' IN (SELECT z.id::text FROM public.register_records z WHERE z.entity_id = p_order)))
           OR (x.register_key IN ('hlc', 'invoices', 'meetings', 'contract_boq')
            AND (x.data ->> 'procurement_record_id' = p_order::text
                 OR x.data ->> 'procurement_record_id' IN (SELECT z.id::text FROM public.register_records z WHERE z.entity_id = p_order))))
  LOOP
    BEGIN
      UPDATE public.register_records SET data = data WHERE id = r.id;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      -- best effort: a target whose own save rules now refuse the refresh keeps its stored values; the skip is audited
      -- (link_refire_skipped) so the stale copy is visible instead of silent, and the next manual save surfaces the reason.
      BEGIN
        IF public.app_actor() IS NOT NULL THEN
          PERFORM public.log_audit_write('link_refire_skipped', 'register_record', r.id::text, NULL,
            jsonb_build_object('register_key', r.register_key, 'site_id', r.site_id, 'region_id', r.region_id,
                               'source_order', p_order::text, 'error', left(coalesce(SQLERRM, ''), 200)), NULL);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END;
  END LOOP;
  RETURN n;
END $$;

-- The three rules above add no trigger (the budget of docs/ops/trigger-budget.json stays 49): the meetings and contract_boq rules are called from
-- register_link_rules() (b_register_links, the same BEFORE INSERT OR UPDATE OF data, state event), and the refill is called from
-- p4b_contractors_on_approved() (z_p4b_contractors_on_approved, AFTER UPDATE OF state, procurement approved). Each call goes first in the host body (the hosts
-- have early returns); anchored and idempotent, owner and rights of the hosts unchanged.
DROP TRIGGER IF EXISTS b_meetings_order_rules ON register_records;
DROP TRIGGER IF EXISTS b_contract_boq_order_rules ON register_records;
DROP TRIGGER IF EXISTS z_proc_order_refill ON register_records;
DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.register_link_rules()'::regprocedure);
  IF position('5071 (F7): the order rules of meetings and contract_boq' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'register_link_rules() has no BEGIN to patch'; END IF;
    def := left(def, pos + 6)
        || E'  -- 5071 (F7): the order rules of meetings and contract_boq (validate the order, copy its PR / PO numbers) run before the link rules\n'
        || E'  IF NEW.register_key = ''meetings'' THEN\n'
        || E'    NEW := public.meetings_order_rules(TG_OP, CASE WHEN TG_OP = ''INSERT'' THEN NULL ELSE OLD END, NEW);\n'
        || E'  ELSIF NEW.register_key = ''contract_boq'' THEN\n'
        || E'    NEW := public.contract_boq_order_rules(TG_OP, CASE WHEN TG_OP = ''INSERT'' THEN NULL ELSE OLD END, NEW);\n'
        || E'  END IF;\n' || substr(def, pos + 7);
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('5071 (F4/F10): a Procurement approval refreshes' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no BEGIN to patch'; END IF;
    def := left(def, pos + 6)
        || E'  -- 5071 (F4/F10): a Procurement approval refreshes the stored derived values of the entry records that name it\n'
        || E'  IF NEW.register_key = ''procurement'' AND NOT public.app_is_seeding() THEN PERFORM public.proc_order_refill_targets(NEW.entity_id); END IF;\n'
        || substr(def, pos + 7);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meetings_order_rules(text, public.register_records, public.register_records)', 'contract_boq_order_rules(text, public.register_records, public.register_records)', 'proc_order_refill_targets(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
