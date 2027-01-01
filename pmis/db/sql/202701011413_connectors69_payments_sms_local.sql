-- connectors69 rows 54 + 7: Payments (Stripe/PayPal) ledger + signed-webhook
-- record, and the SMS local-gateway provider. Additive, OFF by default:
-- the payments connection exists only after an admin saves and enables it
-- in Settings (sealed secret envelope), and the SMS channel keeps its
-- provider until an admin explicitly selects local_http with an audited
-- local-gateway definition. No card data is stored anywhere.
-- Mirror: db/sql/202701011413_connectors69_payments_sms_local.sql and
-- apps/api/prisma/migrations/202701011413_connectors69_payments_sms_local/migration.sql
-- (kept byte-identical).

-- Row 7: widen the SMS provider check; the save door reads the provider catalogue below.
ALTER TABLE public.outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_provider_check;
ALTER TABLE public.outbound_channels ADD CONSTRAINT outbound_channels_provider_check
  CHECK (provider IN ('default', 'custom', 'twilio', 'vonage', 'local_http'));

-- Row 7 (ARC-03, Q21): the per-channel provider list is catalogue rows, not
-- patched function text. cat_outbound_channel_provider holds every provider
-- a built-in channel may save (99999991 pattern: RLS enabled+forced,
-- signed-in read, definer-owner write through the migration-only writer,
-- no application write grant); admin_save_outbound_channel is redefined
-- once, in full, below and reads this catalogue, so a future provider is
-- one writer row plus the constraint widening, never a stored-definition
-- patch. Custom channels keep provider 'custom' (their definition is the
-- provider). The hardcoded constraint above stays the outer bound.
CREATE TABLE IF NOT EXISTS public.cat_outbound_channel_provider (
  channel text NOT NULL,
  provider text NOT NULL,
  ord integer NOT NULL DEFAULT 0,
  added_in text,
  PRIMARY KEY (channel, provider));
ALTER TABLE public.cat_outbound_channel_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_outbound_channel_provider FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  DROP POLICY IF EXISTS cat_read ON public.cat_outbound_channel_provider;
  CREATE POLICY cat_read ON public.cat_outbound_channel_provider FOR SELECT
    TO sham_app, sham_migrator, sham_reset_owner, sham_identity_owner
    USING (public.app_actor() IS NOT NULL);
  DROP POLICY IF EXISTS cat_owner ON public.cat_outbound_channel_provider;
  CREATE POLICY cat_owner ON public.cat_outbound_channel_provider FOR ALL TO sham_definer
    USING (current_user = 'sham_definer') WITH CHECK (current_user = 'sham_definer');
  DROP POLICY IF EXISTS cat_reset ON public.cat_outbound_channel_provider;
  CREATE POLICY cat_reset ON public.cat_outbound_channel_provider FOR SELECT TO sham_reset_owner
    USING (current_user = 'sham_reset_owner');
  DROP POLICY IF EXISTS cat_reset_update ON public.cat_outbound_channel_provider;
  CREATE POLICY cat_reset_update ON public.cat_outbound_channel_provider FOR UPDATE TO sham_reset_owner
    USING (current_user = 'sham_reset_owner') WITH CHECK (current_user = 'sham_reset_owner');
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER TABLE public.cat_outbound_channel_provider OWNER TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.cat_outbound_channel_provider TO sham_reset_owner';
  END IF;
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cat_outbound_channel_provider FROM PUBLIC, sham_app';
END $$;

CREATE OR REPLACE FUNCTION public.cat_outbound_channel_provider_upsert(
  p_channel text, p_provider text, p_ord integer, p_added_in text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_outbound_channel_provider (channel, provider, ord, added_in)
  VALUES (p_channel, p_provider, COALESCE(p_ord, 0), p_added_in)
  ON CONFLICT (channel, provider) DO UPDATE SET ord = EXCLUDED.ord,
    added_in = COALESCE(EXCLUDED.added_in, public.cat_outbound_channel_provider.added_in);
END $$;
DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.cat_outbound_channel_provider_upsert(text,text,integer,text) FROM PUBLIC, sham_app';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.cat_outbound_channel_provider_upsert(text,text,integer,text) OWNER TO sham_definer';
  END IF;
END $$;

-- Seed: the provider list each built-in channel already had (4038 default,
-- 9650 sms twilio/vonage) plus sms local_http from this migration.
SELECT public.cat_outbound_channel_provider_upsert('whatsapp', 'default', 0, '4038');
SELECT public.cat_outbound_channel_provider_upsert('telegram', 'default', 0, '4038');
SELECT public.cat_outbound_channel_provider_upsert('mock', 'default', 0, '4038');
SELECT public.cat_outbound_channel_provider_upsert('sms', 'default', 0, '4038');
SELECT public.cat_outbound_channel_provider_upsert('sms', 'twilio', 1, '9650');
SELECT public.cat_outbound_channel_provider_upsert('sms', 'vonage', 2, '9650');
SELECT public.cat_outbound_channel_provider_upsert('sms', 'local_http', 3, '202701011413');

-- The save door, redefined once in full: 4038 body with the 9626 WhatsApp
-- approved-template keys, the 9627 custom auth-none rule, and provider
-- validation reading cat_outbound_channel_provider (custom_* channels keep
-- provider 'custom'). No stored definition is read or patched.
CREATE OR REPLACE FUNCTION public.admin_save_outbound_channel(p_key text, p_enabled boolean, p_provider text, p_sender text, p_secret_enc text, p_clear_key boolean,
  p_templates jsonb, p_max_attempts integer, p_backoff integer[], p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.outbound_channels; errs jsonb := '[]'::jsonb; snd text := btrim(coalesce(p_sender, '')); haskey boolean; t record; before jsonb; tpl jsonb := coalesce(p_templates, '{}'::jsonb); provs text[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF p_key LIKE 'custom\_%' THEN
    IF coalesce(p_provider, 'default') <> 'custom' THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'custom.'); END IF;
  ELSE
    SELECT array_agg(c.provider ORDER BY c.ord, c.provider) INTO provs
      FROM public.cat_outbound_channel_provider c WHERE c.channel = p_key;
    IF provs IS NULL OR coalesce(p_provider, 'default') <> ALL (provs) THEN
      errs := errs || public.reg_err_item('/provider', 'invalid',
        CASE WHEN provs IS NULL THEN 'default.'
             WHEN cardinality(provs) = 1 THEN provs[1] || '.'
             ELSE array_to_string(provs[1:cardinality(provs) - 1], ', ') || ' or ' || provs[cardinality(provs)] || '.' END);
    END IF;
  END IF;
  IF p_key = 'whatsapp' AND snd <> '' AND snd !~ '^[0-9]{5,30}$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'The sender id of the account (digits).'); END IF;
  IF p_key = 'sms' AND snd <> '' AND snd !~ '^(\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{3,11})$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'A number in international form or a sender name of 3 to 11 letters and digits.'); END IF;
  IF p_key IN ('telegram', 'mock') AND char_length(snd) > 100 THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'At most 100 characters.'); END IF;
  IF jsonb_typeof(tpl) <> 'object' THEN
    errs := errs || public.reg_err_item('/templates', 'invalid', 'An object of texts.');
  ELSE
    FOR t IN SELECT key AS k, value AS v FROM jsonb_each(tpl) LOOP
      IF t.k IN ('approved_template_name', 'approved_template_language') THEN
        IF p_key <> 'whatsapp' THEN errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'Only WhatsApp has an approved template.'); CONTINUE; END IF;
        IF jsonb_typeof(t.v) <> 'string' OR (t.k = 'approved_template_name' AND (t.v #>> '{}') !~ '^[a-z0-9_]{1,512}$')
           OR (t.k = 'approved_template_language' AND (t.v #>> '{}') !~ '^[a-z]{2,3}(_[A-Z]{2})?$') THEN
          errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'A template name (lower-case, digits, underscore) and a language such as en, ar or en_US.');
        END IF;
        CONTINUE;
      END IF;
      IF t.k <> 'default' AND t.k <> ALL (public.outbound_event_kinds()) THEN errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'default or a notification kind.'); CONTINUE; END IF;
      IF jsonb_typeof(t.v) <> 'string' OR char_length(t.v #>> '{}') NOT BETWEEN 1 AND 500
         OR regexp_replace(t.v #>> '{}', '\{(title|event|link|at)\}', '', 'g') ~ '[{}]' THEN
        errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'A text of 1 to 500 characters; only {title}, {event}, {link} and {at} may be used.');
      END IF;
    END LOOP;
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 8 THEN errs := errs || public.reg_err_item('/max_attempts', 'out_of_range', '1 to 8.'); END IF;
  IF p_backoff IS NULL OR cardinality(p_backoff) NOT BETWEEN 1 AND 8 OR EXISTS (SELECT 1 FROM unnest(p_backoff) b WHERE b NOT BETWEEN 1 AND 1440) THEN
    errs := errs || public.reg_err_item('/backoff_minutes', 'out_of_range', '1 to 8 values of 1 to 1440 minutes.');
  END IF;
  IF (tpl ? 'approved_template_name') <> (tpl ? 'approved_template_language') THEN
    errs := errs || public.reg_err_item('/templates', 'required', 'The approved template name and language go together.');
  END IF;
  haskey := CASE WHEN coalesce(p_clear_key, false) THEN false ELSE (p_secret_enc IS NOT NULL OR cur.secret_enc IS NOT NULL) END;
  IF coalesce(p_enabled, false) AND p_key <> 'mock' AND NOT haskey AND coalesce(cur.definition ->> 'auth', '') <> 'none' THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the key of the provider before turning the channel on.'); END IF;
  IF coalesce(p_enabled, false) AND p_key IN ('whatsapp', 'sms') AND snd = '' THEN errs := errs || public.reg_err_item('/sender', 'required', 'Enter the sender before turning the channel on.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('enabled', cur.enabled, 'sender', cur.sender, 'templates', cur.templates, 'max_attempts', cur.max_attempts, 'backoff_minutes', to_jsonb(cur.backoff_minutes), 'has_key', cur.secret_enc IS NOT NULL);
  UPDATE public.outbound_channels SET enabled = p_enabled, provider = coalesce(p_provider, 'default'), sender = snd, templates = tpl, max_attempts = p_max_attempts, backoff_minutes = p_backoff,
    secret_enc = CASE WHEN coalesce(p_clear_key, false) THEN NULL ELSE coalesce(p_secret_enc, secret_enc) END, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE channel = p_key;
  PERFORM public.log_audit_write('outbound_channel_save', 'outbound_channel', p_key, before,
    jsonb_build_object('enabled', p_enabled, 'sender', snd, 'templates', tpl, 'max_attempts', p_max_attempts, 'backoff_minutes', to_jsonb(p_backoff), 'has_key', haskey, 'key_changed', p_secret_enc IS NOT NULL OR coalesce(p_clear_key, false)),
    btrim(p_reason));
  RETURN public.outbound_channels_json();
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
-- Definer policies carry an explicit row scope, never unconditional and
-- never any-actor: a checkout row is visible/writable only to the signed
-- actor who created it (created_by = app_ctx_user()) or to the signed
-- ext_verify job that records signature-verified webhooks; webhook event
-- rows belong to that job alone. No context, another actor, or another
-- job sees nothing.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    DROP POLICY IF EXISTS payment_transactions_definer ON public.payment_transactions;
    CREATE POLICY payment_transactions_definer ON public.payment_transactions TO sham_definer
      USING ((public.app_ctx_user() IS NOT NULL AND created_by = public.app_ctx_user())
             OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'ext_verify'))
      WITH CHECK ((public.app_ctx_user() IS NOT NULL AND created_by = public.app_ctx_user())
             OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'ext_verify'));
    DROP POLICY IF EXISTS payment_webhook_events_definer ON public.payment_webhook_events;
    CREATE POLICY payment_webhook_events_definer ON public.payment_webhook_events TO sham_definer
      USING (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'ext_verify')
      WITH CHECK (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'ext_verify');
  END IF;
END $$;

-- Row 54: pre-provider admin guard door. The API must prove admin.settings
-- before any provider call without holding EXECUTE on calc_require_admin
-- itself; this definer door performs exactly that check and nothing else.
CREATE OR REPLACE FUNCTION public.payments_checkout_guard()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('ok', true);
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
          lower(coalesce(nullif(p_json->>'status', ''), 'created')), public.app_actor())
  ON CONFLICT (provider, reference) DO UPDATE
    SET provider_ref = CASE WHEN lower(payment_transactions.status) IN ('succeeded', 'canceled')
                            THEN payment_transactions.provider_ref ELSE EXCLUDED.provider_ref END,
        status = CASE WHEN lower(payment_transactions.status) IN ('succeeded', 'canceled')
                      THEN payment_transactions.status ELSE EXCLUDED.status END,
        updated_at = now()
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
-- or PayPal verify-API confirmation. Guards, all in this door:
--   * single-row scope: match by (provider, reference) when a reference is
--     present, else by (provider, provider_ref); never an OR across rows.
--   * amount/currency (R2): a succeeded/approved move requires the event
--     amount_minor + currency to equal the recorded checkout exactly; any
--     provided amount/currency that differs blocks the move. A blocked
--     event is still recorded once, with status 'amount_mismatch'.
--   * state transitions (R3): succeeded/canceled are terminal; failed may
--     retry to processing/approved/succeeded/canceled; approved may move
--     to processing/succeeded/failed/canceled; no move ever regresses to
--     a created-like status, and an unknown/recorded status moves nothing.
--   * APPROVED is not paid (R1): the API maps CHECKOUT.ORDER.APPROVED to
--     'approved'; only a completed capture / succeeded intent is
--     'succeeded'.
DROP FUNCTION IF EXISTS public.payments_webhook_record(text, text, text, text, text, text);
CREATE OR REPLACE FUNCTION public.payments_webhook_record(
  p_provider text, p_event_id text, p_event_type text,
  p_reference text, p_provider_ref text, p_status text,
  p_amount_minor integer, p_currency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: payments webhook door called by the API after signature verification there; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the idempotent event row and the matching transaction status.
DECLARE
  v_inserted boolean; v_tx uuid; v_cur text; v_new text := lower(coalesce(nullif(p_status, ''), 'recorded'));
  v_amount integer; v_currency text; v_mismatch boolean := false; v_allowed boolean := false;
  v_event_status text;
BEGIN
  IF NOT (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') = 'ext_verify') THEN
    RAISE EXCEPTION 'payments webhook: permission denied (ext_verify job context required)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reference IS NOT NULL THEN
    SELECT id, lower(status), amount_minor, currency INTO v_tx, v_cur, v_amount, v_currency
      FROM public.payment_transactions
     WHERE provider = p_provider AND reference = p_reference FOR UPDATE;
  ELSIF p_provider_ref IS NOT NULL THEN
    SELECT id, lower(status), amount_minor, currency INTO v_tx, v_cur, v_amount, v_currency
      FROM public.payment_transactions
     WHERE provider = p_provider AND provider_ref = p_provider_ref FOR UPDATE;
  END IF;
  IF v_tx IS NOT NULL THEN
    v_mismatch := (v_new IN ('succeeded', 'approved')
                     AND (p_amount_minor IS NULL OR p_currency IS NULL
                          OR p_amount_minor <> v_amount OR upper(p_currency) <> v_currency))
               OR (p_amount_minor IS NOT NULL AND p_amount_minor <> v_amount)
               OR (p_currency IS NOT NULL AND upper(p_currency) <> v_currency);
    v_allowed := NOT v_mismatch AND CASE
      WHEN v_cur IN ('succeeded', 'canceled') THEN v_new = v_cur
      WHEN v_cur = 'failed' THEN v_new IN ('failed', 'processing', 'approved', 'succeeded', 'canceled')
      WHEN v_cur = 'approved' THEN v_new IN ('approved', 'processing', 'succeeded', 'failed', 'canceled')
      WHEN v_cur = 'processing' THEN v_new IN ('processing', 'approved', 'succeeded', 'failed', 'canceled')
      ELSE v_new IN ('processing', 'approved', 'succeeded', 'failed', 'canceled')
    END;
  END IF;
  v_event_status := CASE WHEN v_mismatch THEN 'amount_mismatch' ELSE v_new END;
  INSERT INTO public.payment_webhook_events (provider, event_id, event_type, reference, provider_ref, status)
  VALUES (p_provider, p_event_id, coalesce(p_event_type, ''), p_reference, p_provider_ref, v_event_status)
  ON CONFLICT (provider, event_id) DO NOTHING
  RETURNING true INTO v_inserted;
  IF coalesce(v_inserted, false) AND v_allowed AND v_new <> v_cur THEN
    UPDATE public.payment_transactions
       SET status = v_new, updated_at = now()
     WHERE id = v_tx;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'duplicate', NOT coalesce(v_inserted, false),
    'applied', coalesce(v_inserted, false) AND v_allowed AND v_new <> coalesce(v_cur, ''),
    'amount_mismatch', v_mismatch,
    'provider', p_provider, 'event_id', p_event_id, 'transaction_id', v_tx,
    'status', CASE WHEN coalesce(v_inserted, false) AND v_allowed THEN v_new ELSE v_cur END);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_sms_local_gateway(jsonb,text)',
      'payments_checkout_guard()',
      'payments_record_checkout(jsonb,text)',
      'payments_webhook_record(text,text,text,text,text,text,integer,text)'] LOOP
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
    PERFORM public.cat_reset_table_upsert('payment_webhook_events', 'log', NULL, NULL, 0, NULL,
      'row 54: payments signed-webhook event log is append-only; reset keeps it');
    PERFORM public.cat_reset_table_upsert('cat_outbound_channel_provider', 'keep', NULL, NULL, 0, NULL,
      'row 7: outbound channel provider catalogue is configuration (ARC-03)');
  END IF;
END $$;

-- Reset-role rights on the classified payment tables (legal-hold reset check).
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.payment_transactions TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.payment_webhook_events TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN
  IF to_regclass('public.cat_table_grant') IS NOT NULL THEN
    PERFORM public.cat_table_grant_upsert('cat_outbound_channel_provider', true,
      'ARC-03 catalogue, migration-written only');
  END IF;
END $$;
