-- 3290_invoice_match_rule: the invoice over-receipt rule on the register rules screen (I2; contract 0.15.3290).
-- Mirror: db/sql/3290_invoice_match_rule.sql (kept identical to prisma/migrations/3290_invoice_match_rule/migration.sql).
--
-- Additive: one rule key and one audit function. No table, column, policy, role or permission key. Nothing is deleted.
--   Rule `over_receipt_block` of the Invoices register (Settings > Register rules, the 0430 screen: register_rule_catalogue / admin_register_rules), OFF by default = warn.
--   OFF: an over-billed invoice only warns (the I1 panel). ON: approving an invoice is refused by the API (422 approval_blocked) while its invoice-receipt match says over_billed.
--   The tolerance stays the existing finance_hub.match_tolerance_pct (Settings > Screens > Finance hub); the Paid block stays finance_hub.block_payment. Neither is touched here.
--   The rule is edited only through admin_register_rules (System Admin or a delegate of fields edit, a reason, If-Match, audit register_rules): this migration adds no writer.
--   invoice_match_override_log: a System Admin or settings delegate may approve an over-billed invoice while the rule is ON; the override is kept in the audit log with a reason.
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions SET rules = '{"over_receipt_block": false}'::jsonb || coalesce(rules, '{}'::jsonb) WHERE register_key = 'invoices';

-- The catalogue entry: patched in place and idempotently (the function is redefined by other migrations, so it is never replaced whole).
DO $$
DECLARE def text; marker text := 'SELECT jsonb_build_array(';
BEGIN
  def := pg_get_functiondef('public.register_rule_catalogue()'::regprocedure);
  IF position('over_receipt_block' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'register_rule_catalogue() has no jsonb_build_array to extend'; END IF;
    EXECUTE replace(def, marker, marker || E'\n    jsonb_build_object(''register_key'', ''invoices'', ''key'', ''over_receipt_block'', ''type'', ''boolean'', ''default'', false,\n'
      || E'      ''label_en'', ''Refuse approving an invoice that bills more than was received (off: it only warns)'', ''label_ar'', ''رفض اعتماد فاتورة تفوتر أكثر من المستلم (متوقف: تحذير فقط)''),');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION invoice_match_override_log(p_invoice uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.log_audit_write('invoice_match_override', 'invoice', p_invoice::text, NULL, jsonb_build_object('approved_over_billed', true), btrim(p_reason));
  RETURN jsonb_build_object('logged', true);
END $$;

DO $$
BEGIN
  ALTER FUNCTION invoice_match_override_log(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION invoice_match_override_log(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION invoice_match_override_log(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION invoice_match_override_log(uuid, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('invoice_match_rule_applied', 'invoices', NULL, jsonb_build_object('rule', 'over_receipt_block', 'screen', 'register_rules', 'audit', jsonb_build_array('register_rules', 'invoice_match_override')),
        'Invoice over-receipt rule on the register rules screen (migration 3290).');
