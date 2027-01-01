-- connectors69 rows 54 + 7: Payments (Stripe/PayPal) ledger + signed-webhook
-- record, and the SMS local-gateway provider. Additive, OFF by default:
-- the payments connection exists only after an admin saves and enables it
-- in Settings (sealed secret envelope), and the SMS channel keeps its
-- provider until an admin explicitly selects local_http with an audited
-- local-gateway definition. No card data is stored anywhere.
-- Mirror: db/sql/202701010300_connectors69_payments_sms_local.sql and
-- apps/api/prisma/migrations/202701010300_connectors69_payments_sms_local/migration.sql
-- (kept byte-identical).

-- Row 7: widen the SMS provider check and the save door (9650 pattern).
ALTER TABLE public.outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_provider_check;
ALTER TABLE public.outbound_channels ADD CONSTRAINT outbound_channels_provider_check
  CHECK (provider IN ('default', 'custom', 'twilio', 'vonage', 'local_http'));

DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'::regprocedure);
  IF position('local_http' IN def) = 0 THEN
    n := E'  IF p_key = ''sms'' AND coalesce(p_provider, ''default'') NOT IN (''default'', ''twilio'', ''vonage'') THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''default, twilio or vonage.''); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'connectors69 admin_save_outbound_channel: provider line % times, expected 1', cnt; END IF;
    def := replace(def, n,
      E'  IF p_key = ''sms'' AND coalesce(p_provider, ''default'') NOT IN (''default'', ''twilio'', ''vonage'', ''local_http'') THEN errs := errs || public.reg_err_item(''/provider'', ''invalid'', ''default, twilio, vonage or local_http.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

-- Row 7: audited save of the SMS local-gateway definition on the sms row.
-- The API validates the allowlist/private-address rules before this door;
-- the door re-checks the shape, stores the definition (never a secret),
-- and audits before/after. Sends re-validate and pin in the adapter.
CREATE OR REPLACE FUNCTION public.admin_save_sms_local_gateway(p_definition jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.outbound_channels; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(coalesce(p_definition, 'null'::jsonb)) <> 'object'
     OR coalesce((p_definition->>'enabled')::boolean, false) IS NOT TRUE
     OR coalesce(p_definition->>'endpoint', '') !~ '^https?://[^@[:space:]]+$'
     OR jsonb_typeof(coalesce(p_definition->'allowlist', 'null'::jsonb)) <> 'array'
     OR jsonb_array_length(p_definition->'allowlist') NOT BETWEEN 1 AND 8
     OR coalesce(p_definition->>'auth', '') NOT IN ('bearer', 'basic') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/local_gateway', 'invalid',
        'An enabled local gateway with an http(s) endpoint, 1 to 8 allowlist entries and bearer or basic auth.'))));
  END IF;
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = 'sms' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  before := coalesce(cur.definition->'local_gateway', 'null'::jsonb);
  UPDATE public.outbound_channels
     SET definition = coalesce(definition, '{}'::jsonb) || jsonb_build_object('local_gateway', p_definition),
         version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE channel = 'sms';
  PERFORM public.log_audit_write('sms_local_gateway_save', 'outbound_channel', 'sms', before,
    p_definition, btrim(p_reason));
  RETURN public.outbound_channels_json();
END $$;

-- Row 54: one row per checkout the system created, and one row per signed
-- webhook event (idempotent by provider + event id).
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('stripe', 'paypal')),
  provider_ref text NOT NULL CHECK (char_length(provider_ref) BETWEEN 1 AND 200),
  reference text NOT NULL CHECK (char_length(reference) BETWEEN 3 AND 120),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'created' CHECK (char_length(status) BETWEEN 1 AND 60),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref),
  UNIQUE (provider, reference));
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  provider text NOT NULL CHECK (provider IN ('stripe', 'paypal')),
  event_id text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 200),
  event_type text NOT NULL DEFAULT '' CHECK (char_length(event_type) <= 200),
  reference text,
  provider_ref text,
  status text NOT NULL DEFAULT 'recorded' CHECK (char_length(status) BETWEEN 1 AND 60),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id));
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events FORCE ROW LEVEL SECURITY;
-- Definer policies are actor/job-guarded (CORE-14 pattern), never
-- unconditional: checkout runs with a signed admin actor, the signed
-- webhook door runs in a signed job context; no context sees nothing.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    DROP POLICY IF EXISTS payment_transactions_definer ON public.payment_transactions;
    CREATE POLICY payment_transactions_definer ON public.payment_transactions TO sham_definer
      USING (public.app_ctx_user() IS NOT NULL OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))
      WITH CHECK (public.app_ctx_user() IS NOT NULL OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
    DROP POLICY IF EXISTS payment_webhook_events_definer ON public.payment_webhook_events;
    CREATE POLICY payment_webhook_events_definer ON public.payment_webhook_events TO sham_definer
      USING (public.app_ctx_user() IS NOT NULL OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))
      WITH CHECK (public.app_ctx_user() IS NOT NULL OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;

-- Row 54: record one created checkout (admin.settings caller, audited).
CREATE OR REPLACE FUNCTION public.payments_record_checkout(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.payment_transactions (provider, provider_ref, reference, amount_minor, currency, status, created_by)
  VALUES (p_json->>'provider', p_json->>'provider_ref', p_json->>'reference',
          (p_json->>'amount_minor')::integer, upper(p_json->>'currency'),
          coalesce(nullif(p_json->>'status', ''), 'created'), public.app_actor())
  ON CONFLICT (provider, reference) DO UPDATE
    SET provider_ref = EXCLUDED.provider_ref, status = EXCLUDED.status, updated_at = now()
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('payments_checkout_create', 'payment_transaction', v_id::text, NULL,
    jsonb_build_object('provider', p_json->>'provider', 'provider_ref', p_json->>'provider_ref',
      'reference', p_json->>'reference', 'amount_minor', (p_json->>'amount_minor')::integer,
      'currency', upper(p_json->>'currency')), btrim(p_reason));
  RETURN jsonb_build_object('id', v_id, 'provider', p_json->>'provider',
    'provider_ref', p_json->>'provider_ref', 'reference', p_json->>'reference');
END $$;

-- Row 54: record one signature-verified webhook event exactly once and
-- move the matching transaction. Called by the API only after Stripe HMAC
-- or PayPal verify-API confirmation.
CREATE OR REPLACE FUNCTION public.payments_webhook_record(
  p_provider text, p_event_id text, p_event_type text,
  p_reference text, p_provider_ref text, p_status text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: payments webhook door called by the API after signature verification there; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the idempotent event row and the matching transaction status.
DECLARE v_inserted boolean; v_tx uuid;
BEGIN
  INSERT INTO public.payment_webhook_events (provider, event_id, event_type, reference, provider_ref, status)
  VALUES (p_provider, p_event_id, coalesce(p_event_type, ''), p_reference, p_provider_ref, coalesce(p_status, 'recorded'))
  ON CONFLICT (provider, event_id) DO NOTHING
  RETURNING true INTO v_inserted;
  IF coalesce(v_inserted, false) THEN
    UPDATE public.payment_transactions
       SET status = coalesce(p_status, status), updated_at = now()
     WHERE provider = p_provider
       AND ((p_reference IS NOT NULL AND reference = p_reference)
         OR (p_provider_ref IS NOT NULL AND provider_ref = p_provider_ref))
    RETURNING id INTO v_tx;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'duplicate', NOT coalesce(v_inserted, false),
    'provider', p_provider, 'event_id', p_event_id, 'transaction_id', v_tx);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_sms_local_gateway(jsonb,text)',
      'payments_record_checkout(jsonb,text)',
      'payments_webhook_record(text,text,text,text,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Reset catalogue rows (upgrade path; on a fresh database the catalogue
-- seed reads docs/ops/data-reset.md, where both tables are declared).
DO $$ BEGIN
  IF to_regclass('public.cat_reset_table') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('payment_transactions', 'keep', NULL, NULL, 0, NULL,
      'row 54: payments checkout ledger is a financial record; reset keeps it');
    PERFORM public.cat_reset_table_upsert('payment_webhook_events', 'keep', NULL, NULL, 0, NULL,
      'row 54: payments signed-webhook event log is append-only; reset keeps it');
  END IF;
END $$;
