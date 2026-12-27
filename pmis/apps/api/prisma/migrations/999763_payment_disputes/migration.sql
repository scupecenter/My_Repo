-- 999763_payment_disputes: package 41 payment side in carrier #4067.
-- Stripe/PayPal disputes beside existing checkout/settlement/refund/
-- idempotency and the sealed seller key in Settings. State recorded into
-- automation_event_outbox + audit only; no parallel ledger. OFF by default.
-- Mirror: db/sql/999763_payment_disputes.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('payment.disputes',
   '{"enabled":false,"evidence_days":7,"auto_accept_below_minor":0}'::jsonb,
   'Payment disputes (999763, package 41): Stripe/PayPal dispute states, evidence deadline, respond/accept. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('payment.disputes', 'integrations', 'object',
   '{"enabled":false,"evidence_days":7,"auto_accept_below_minor":0}'::jsonb,
   'admin_save_setting', '/settings/marketplace',
   'Payment disputes (999763): enable switch, evidence days, auto-accept threshold.',
   'payment disputes (999763)', now(), ARRAY['global'],
   '{"required_keys":["enabled","evidence_days","auto_accept_below_minor"]}'::jsonb,
   '{"control":"json","section":"screens/marketplace","label_en":"Payment disputes","label_ar":"نزاعات الدفع","order":766}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/marketplace","en":"App Marketplace","ar":"سوق التطبيقات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.payment_dispute_record(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_ref text := nullif(p ->> 'dispute_ref', '');
  v_state text := nullif(p ->> 'state', '');
BEGIN
  IF v_ref IS NULL OR v_state NOT IN ('open','under_review','won','lost','accepted') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'dispute_ref and a known state are required');
  END IF;
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('payment-dispute:' || v_ref || ':' || v_state, 'payment', 'payment.dispute.' || v_state,
          'invoices', coalesce(nullif(p ->> 'invoice_id', ''), v_ref))
  ON CONFLICT (dedupe_key) DO NOTHING;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('payment_dispute', 'payment_dispute', v_ref,
    jsonb_build_object('state', v_state, 'provider', p ->> 'provider', 'invoice_id', p ->> 'invoice_id'),
    coalesce(nullif(p ->> 'reason', ''), 'payment dispute recorded'))
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'dispute_ref', v_ref, 'state', v_state);
END $$;

DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.payment_dispute_record(jsonb) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.payment_dispute_record(jsonb) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.payment_dispute_record(jsonb) TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999763',
  jsonb_build_object('packages', jsonb_build_array(41), 'note', 'Stripe/PayPal disputes; off by default.'),
  '999763 payment disputes')
ON CONFLICT DO NOTHING;
