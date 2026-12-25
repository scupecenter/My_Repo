-- 999994: Payment Milestone linked to contract/PO/IPC (Ahmed, Coding priority 1, 2026-12-25).
--
-- Gap closed: a milestone weight was display only (10030) and no payment milestone linked a
-- tranche to an existing contract/order/IPC (payment_milestone/IPC search on main: zero).
-- Built only over the existing tables/services, no parallel table, register or engine:
--   * A payment-milestone tranche is an existing Invoices register record carrying the new
--     optional fields milestone_code (workflow milestone/stage code), contract_id
--     (pmo_contracts) and payment_milestone_pct, beside the existing procurement_record_id
--     (the PO/order). An IPC (Interim Payment Certificate) is the same record with the new
--     InvoiceKind value 'IPC' plus ipc_no; saving one emits through the one existing
--     automation_emit_event intake into automation_event_outbox (dedupe per record version).
--   * Optional from Settings: finance_hub.payment_milestones (default OFF, fields inert,
--     nothing validated or emitted) and finance_hub.payment_milestone_weight_computational
--     (default OFF, milestone weight stays display only; ON, it counts computationally in
--     the earned-weight figure of GET /finance-hub/payment-milestones, feeding EVM reading
--     without changing task-weight progress math).
--   * When ON, the API refuses (422, save rolls back) a tranche whose milestone does not
--     exist in a published workflow version, whose order/contract does not exist, whose
--     percent is outside (0,100], or whose cumulative percent for the milestone on the
--     order exceeds 100.
-- Only ui_features_seed()/ui_features_validate() are patched in place (idempotent, anchors
-- checked, written to survive the other finance_hub patches, as 1065). No new table, no
-- permission change. Contract 0.15.999994. Mirror: db/sql/999994_payment_milestone_po_ipc.sql
-- (byte-identical; check-mirrors.sh enforces it).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
      IF s ? 'payment_milestones' AND jsonb_typeof(s -> 'payment_milestones') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/payment_milestones', 'invalid', 'On or off.');
      END IF;
      IF s ? 'payment_milestone_weight_computational' AND jsonb_typeof(s -> 'payment_milestone_weight_computational') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/payment_milestone_weight_computational', 'invalid', 'On or off.');
      END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('payment_milestones' IN src) = 0 THEN
    IF position('"block_payment": false' IN src) > 0 THEN
      src := replace(src, '"block_payment": false',
        '"block_payment": false, "payment_milestones": false, "payment_milestone_weight_computational": false');
    ELSIF position('"block_payment": true' IN src) > 0 THEN
      src := replace(src, '"block_payment": true',
        '"block_payment": true, "payment_milestones": false, "payment_milestone_weight_computational": false');
    ELSE
      RAISE EXCEPTION 'ui_features_seed(): the finance_hub block_payment seed is missing';
    END IF;
    EXECUTE src;
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('payment_milestones' IN src) = 0 THEN
    IF position('''match_tolerance_pct'', ''block_payment'')' IN src) = 0
       OR position(E'      IF s ? ''settle_warn_days'' THEN' IN src) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate(): the finance_hub block is missing';
    END IF;
    src := replace(src, '''match_tolerance_pct'', ''block_payment'')',
      '''match_tolerance_pct'', ''block_payment'', ''payment_milestones'', ''payment_milestone_weight_computational'')');
    src := replace(src, E'      IF s ? ''settle_warn_days'' THEN', blk || E'      IF s ? ''settle_warn_days'' THEN');
    EXECUTE src;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- IPC over the existing Invoices register: a kind, not a new register.
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('InvoiceKind', 'IPC', 'IPC (Interim Payment Certificate)', 'شهادة دفع مرحلية (IPC)', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The optional link fields on the existing Invoices register (form is generated from these).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'milestone_code',        'Payment milestone (code)',       'معلم الدفع (الرمز)',          'text',   false, false, false, NULL, true,  'Payment milestone', 140, NULL),
  ('invoices', 'contract_id',           'Contract (id)',                  'العقد (المعرف)',              'text',   false, false, false, NULL, false, 'Payment milestone', 150, NULL),
  ('invoices', 'payment_milestone_pct', 'Payment milestone %',            'نسبة معلم الدفع %',           'number', false, false, false, NULL, true,  'Payment milestone', 160, NULL),
  ('invoices', 'ipc_no',                'IPC No.',                        'رقم شهادة الدفع (IPC)',       'text',   false, false, false, NULL, true,  'Payment milestone', 170, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('payment_milestone_po_ipc_applied', 'migration', '999994_payment_milestone_po_ipc',
        jsonb_build_object('migration', '999994_payment_milestone_po_ipc',
          'settings', ARRAY['finance_hub.payment_milestones', 'finance_hub.payment_milestone_weight_computational'],
          'invoice_fields', ARRAY['milestone_code', 'contract_id', 'payment_milestone_pct', 'ipc_no'],
          'invoice_kind', 'IPC', 'outbox_event', 'finance/payment_milestone_ipc',
          'default_off', true, 'new_table', false),
        'Migration 999994: payment milestone linked to contract/PO/IPC over the existing Invoices register and Outbox, settings-gated, default off.');
