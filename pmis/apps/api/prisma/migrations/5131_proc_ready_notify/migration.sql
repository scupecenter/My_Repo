-- 5131_proc_ready_notify (deep review F6): the procurement-approved ready-notify existed for optical fiber only
-- (0174, folded into p4b_contractors_on_approved by 1369): when a scope-HLC Procurement record is approved and the
-- site has no HLC record yet, the HLC entry holders are told their work can start. The other procurement-linked
-- registers (warehouse, issues, quality, dismantle, car_dispatcher, financial_advances, invoices, change_control,
-- meetings, contract_boq) got no signal; their holders learned about an approved order only by looking. Grid power
-- stays parked: 0174 records "GECOL has no Procurement scope (now named grid power) (Q56): its flow is a separate
-- decision", and the review keeps that half out.
--
-- The same pattern, patched into the same host (no new trigger: the budget of docs/ops/trigger-budget.json is
-- unchanged): on a procurement approval, for every procurement-linked register above that is enabled and has no
-- current, non-voided record for the site yet, the entry holders of the register row (reg_entry_holders) get one
-- register_assigned notice ("Procurement approved: <what> can be entered" -- per register: warehouse receipts,
-- issues, quality inspections, dismantle work; the other registers get "<register> data", linked to the procurement
-- record); the approver is not notified, as before. The HLC branch keeps its own rule and message. The patch is
-- anchored, idempotent and keeps the owner and the rights of the host; no table, grant, role, permission, default
-- or trigger change.
-- Mirror: db/sql/5131_proc_ready_notify.sql (kept byte-identical).

DO $$
DECLARE def text; blk text; pos int; out text;
BEGIN
  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('5131 (F6): the first approved procurement record of a site' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'v_rk record; ' || substr(def, pos + 8);
    blk := E'    -- 5131 (F6): the first approved procurement record of a site tells the entry holders of every procurement-linked register that their work can start (the HLC branch below keeps its own signal; grid power stays parked on Q56)\n'
      || E'    IF NOT public.app_is_seeding() AND NOT NEW.historical_direct_approved AND NEW.site_id IS NOT NULL THEN\n'
      || E'      v_actor := public.app_actor();\n'
      || E'      FOR v_rk IN SELECT d.register_key, d.name_en FROM public.register_definitions d\n'
      || E'                  WHERE d.register_key IN (''warehouse'', ''issues'', ''quality'', ''dismantle'', ''car_dispatcher'', ''financial_advances'', ''invoices'', ''change_control'', ''meetings'', ''contract_boq'')\n'
      || E'                    AND d.enabled AND d.is_active ORDER BY d.sort_order, d.register_key LOOP\n'
      || E'        IF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = v_rk.register_key AND x.site_id = NEW.site_id AND x.is_current AND x.state <> ''voided'') THEN\n'
      || E'          FOR v_h IN SELECT e.user_id FROM public.reg_entry_holders(v_rk.register_key, NEW.region_id) e LOOP\n'
      || E'            IF v_actor IS NULL OR v_h.user_id <> v_actor THEN\n'
      || E'              PERFORM public.reg_notify(v_h.user_id, ''register_assigned'', ''Procurement approved: '' || CASE v_rk.register_key WHEN ''warehouse'' THEN ''warehouse receipts'' WHEN ''issues'' THEN ''issues'' WHEN ''quality'' THEN ''quality inspections'' WHEN ''dismantle'' THEN ''dismantle work'' ELSE v_rk.name_en || '' data'' END || '' can be entered'', public.reg_label(NEW.id), NEW.id);\n'
      || E'            END IF;\n'
      || E'          END LOOP;\n'
      || E'        END IF;\n'
      || E'      END LOOP;\n'
      || E'    END IF;\n';
    pos := position(E'  IF NEW.register_key = ''procurement'' THEN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no procurement branch to patch'; END IF;
    pos := pos + length(E'  IF NEW.register_key = ''procurement'' THEN\n');
    out := left(def, pos - 1) || blk || substr(def, pos);
    EXECUTE out;
  END IF;
END $$;
