-- 999842_marketplace_payments (packages 34 + part of 41, carrier #3345): native
-- Stripe + PayPal checkout/webhook/refund for paid App Marketplace packages.
-- Config lives in one settings row (marketplace.payments, OFF by default, sealed
-- secrets only, entered and live-tested from the Settings screen; no env, no
-- installer). Checkouts are the licence record: a paid checkout entitles the
-- package install; a full refund revokes it. Every payment event is emitted
-- once into the one automation_event_outbox (dedupe by provider event id);
-- unmatched/conflicting events land there as dead letters, never silently.
-- Also: full row delete for marketplace.remote_catalog / marketplace.payments
-- (delete means the settings row is gone, not emptied), and the marketplace
-- approval workflow drops the separate installer role: requester != approver
-- stays, and the approver applies (two-person rule, no third installer).
-- Mirror: db/sql/999842_marketplace_payments.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.marketplace_payment_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('stripe', 'paypal')),
  package_key text NOT NULL CHECK (package_key ~ '^[a-z][a-z0-9_-]{1,60}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'partially_refunded')),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  provider_ref text,
  payment_ref text,
  refunded_minor integer NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  created_by uuid REFERENCES public.users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS marketplace_payment_checkouts_pkg
  ON public.marketplace_payment_checkouts (package_key, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_payment_checkouts_provider_ref
  ON public.marketplace_payment_checkouts (provider, provider_ref) WHERE provider_ref IS NOT NULL;
ALTER TABLE public.marketplace_payment_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_payment_checkouts FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.marketplace_payment_checkouts TO pmis_definer;

-- Config read/save doors (service-only read: sealed secrets never reach a screen).
CREATE OR REPLACE FUNCTION public.marketplace_payments_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'marketplace.payments';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'stripe', coalesce(v -> 'stripe', '{}'::jsonb),
    'paypal', coalesce(v -> 'paypal', '{}'::jsonb),
    'mappings', coalesce(v -> 'mappings', '[]'::jsonb),
    'version', coalesce((v ->> 'version')::int,
      CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END));
END $$;

-- Webhook-path config read (no signed-in actor): sealed values only, granted
-- to the app role alone; the service decrypts in memory to verify signatures.
CREATE OR REPLACE FUNCTION public.marketplace_payments_webhook_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT jsonb_build_object(
      'enabled', coalesce((value ->> 'enabled')::boolean, false),
      'stripe', coalesce(value -> 'stripe', '{}'::jsonb),
      'paypal', coalesce(value -> 'paypal', '{}'::jsonb))
    FROM public.settings WHERE key = 'marketplace.payments'),
    '{"enabled": false, "stripe": {}, "paypal": {}}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.admin_save_marketplace_payments(
  p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('marketplace.payments', '{"enabled": false, "stripe": {}, "paypal": {}, "mappings": []}'::jsonb,
    'Activation: native Stripe/PayPal marketplace payments. Changed only through admin_save_marketplace_payments.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'marketplace.payments' FOR UPDATE;
  cur := public.marketplace_payments_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', coalesce((p_value ->> 'enabled')::boolean, false),
      'stripe', coalesce(p_value -> 'stripe', '{}'::jsonb),
      'paypal', coalesce(p_value -> 'paypal', '{}'::jsonb),
      'mappings', coalesce(p_value -> 'mappings', '[]'::jsonb),
      'version', v + 1),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'marketplace.payments';
  -- Audit records presence/fingerprints only, never a sealed secret.
  PERFORM public.log_audit_write('marketplace_payments_update', 'setting', 'marketplace.payments',
    jsonb_build_object('enabled', cur -> 'enabled'),
    jsonb_build_object('enabled', coalesce((p_value ->> 'enabled')::boolean, false),
      'stripe_fingerprint', p_value -> 'stripe' ->> 'fingerprint',
      'paypal_fingerprint', p_value -> 'paypal' ->> 'fingerprint',
      'mappings', jsonb_array_length(coalesce(p_value -> 'mappings', '[]'::jsonb))),
    btrim(p_reason));
  RETURN jsonb_build_object('version', v + 1);
END $$;

-- Full delete: the settings row itself is deleted (whitelisted keys only).
CREATE OR REPLACE FUNCTION public.admin_delete_marketplace_setting(
  p_key text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; gone int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('marketplace.remote_catalog', 'marketplace.payments') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  cur := CASE WHEN p_key = 'marketplace.payments'
    THEN public.marketplace_payments_json() ELSE public.marketplace_remote_json() END;
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND EXISTS (SELECT 1 FROM public.settings WHERE key = p_key)
     AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.settings WHERE key = p_key;
  GET DIAGNOSTICS gone = ROW_COUNT;
  PERFORM public.log_audit_write('marketplace_setting_deleted', 'setting', p_key,
    jsonb_build_object('existed', gone > 0), jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'row_deleted', gone > 0);
END $$;

CREATE OR REPLACE FUNCTION public.marketplace_payment_checkout_create(
  p_provider text, p_package_key text, p_amount_minor integer, p_currency text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.marketplace_payment_checkouts
    (provider, package_key, amount_minor, currency, created_by)
  VALUES (p_provider, p_package_key, p_amount_minor, p_currency, public.app_actor())
  RETURNING marketplace_payment_checkouts.id INTO id;
  RETURN jsonb_build_object('id', id, 'status', 'pending');
END $$;

CREATE OR REPLACE FUNCTION public.marketplace_payment_checkout_attach(
  p_id uuid, p_provider_ref text, p_payment_ref text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.marketplace_payment_checkouts
     SET provider_ref = coalesce(p_provider_ref, provider_ref),
         payment_ref = coalesce(p_payment_ref, payment_ref),
         updated_at = clock_timestamp(), row_version = row_version + 1
   WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Webhook door: called only after the service verified the provider signature
-- (Stripe HMAC / PayPal verify-webhook-signature). Idempotent by provider
-- event id through the outbox dedupe key; amount/currency must match the
-- checkout or the event is a dead letter and no entitlement is granted.
CREATE OR REPLACE FUNCTION public.marketplace_payment_event_apply(
  p_provider text, p_event_id text, p_kind text, p_checkout_ref text,
  p_provider_ref text, p_payment_ref text, p_amount_minor integer, p_currency text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.marketplace_payment_checkouts%ROWTYPE; dedupe text; inserted boolean; outcome text;
BEGIN
  IF p_provider NOT IN ('stripe', 'paypal') OR p_kind NOT IN ('paid', 'refunded', 'failed')
     OR coalesce(btrim(p_event_id), '') = '' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  dedupe := 'marketplace-payment:' || p_provider || ':' || left(p_event_id, 160);
  SELECT * INTO c FROM public.marketplace_payment_checkouts
   WHERE (p_checkout_ref IS NOT NULL AND id::text = p_checkout_ref AND provider = p_provider)
      OR (p_provider_ref IS NOT NULL AND provider_ref = p_provider_ref AND provider = p_provider)
      OR (p_payment_ref IS NOT NULL AND payment_ref = p_payment_ref AND provider = p_provider)
   ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, status, last_error)
    VALUES (dedupe, 'marketplace', 'payment_' || p_kind,
      jsonb_build_object('provider', p_provider, 'event_id', p_event_id, 'kind', p_kind,
        'checkout_ref', p_checkout_ref, 'provider_ref', p_provider_ref, 'payment_ref', p_payment_ref),
      'dead', 'unmatched marketplace payment event')
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('status', 'unmatched', 'dead_letter', true);
  END IF;
  IF p_kind = 'paid' AND p_amount_minor IS NOT NULL
     AND (p_amount_minor <> c.amount_minor OR coalesce(p_currency, c.currency) <> c.currency) THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, status, last_error)
    VALUES (dedupe, 'marketplace', 'payment_paid',
      jsonb_build_object('provider', p_provider, 'event_id', p_event_id, 'checkout_id', c.id,
        'package_key', c.package_key, 'expected_minor', c.amount_minor, 'got_minor', p_amount_minor),
      'dead', 'amount/currency mismatch')
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('status', 'conflict', 'dead_letter', true, 'checkout_id', c.id);
  END IF;
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject)
  VALUES (dedupe, 'marketplace', 'payment_' || p_kind,
    jsonb_build_object('provider', p_provider, 'event_id', p_event_id, 'kind', p_kind,
      'checkout_id', c.id, 'package_key', c.package_key,
      'amount_minor', coalesce(p_amount_minor, c.amount_minor), 'currency', c.currency))
  ON CONFLICT (dedupe_key) DO NOTHING;
  inserted := FOUND;
  IF NOT inserted THEN
    RETURN jsonb_build_object('status', 'duplicate', 'checkout_id', c.id);
  END IF;
  IF p_kind = 'paid' AND c.status = 'pending' THEN
    UPDATE public.marketplace_payment_checkouts
       SET status = 'paid', payment_ref = coalesce(p_payment_ref, payment_ref),
           provider_ref = coalesce(provider_ref, p_provider_ref),
           updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = c.id;
    outcome := 'paid';
  ELSIF p_kind = 'failed' AND c.status = 'pending' THEN
    UPDATE public.marketplace_payment_checkouts
       SET status = 'failed', updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = c.id;
    outcome := 'failed';
  ELSIF p_kind = 'refunded' AND c.status IN ('paid', 'partially_refunded') THEN
    UPDATE public.marketplace_payment_checkouts
       SET refunded_minor = least(amount_minor, refunded_minor + coalesce(p_amount_minor, amount_minor)),
           status = CASE WHEN refunded_minor + coalesce(p_amount_minor, amount_minor) >= amount_minor
             THEN 'refunded' ELSE 'partially_refunded' END,
           updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = c.id;
    outcome := 'refunded';
  ELSE
    outcome := 'ignored_transition';
  END IF;
  PERFORM public.log_audit_write('marketplace_payment_' || p_kind, 'marketplace_payment', c.id::text,
    jsonb_build_object('status', c.status),
    jsonb_build_object('provider', p_provider, 'package_key', c.package_key, 'outcome', outcome), p_event_id);
  RETURN jsonb_build_object('status', outcome, 'checkout_id', c.id, 'package_key', c.package_key);
END $$;

CREATE OR REPLACE FUNCTION public.marketplace_payment_entitled(p_package_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.marketplace_payment_checkouts
    WHERE package_key = p_package_key AND status IN ('paid', 'partially_refunded'))
$$;

CREATE OR REPLACE FUNCTION public.marketplace_payment_checkouts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.created_at DESC) FROM (
    SELECT id, provider, package_key, status, amount_minor, currency, provider_ref,
           payment_ref, refunded_minor, created_at, updated_at
      FROM public.marketplace_payment_checkouts ORDER BY created_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

-- Installer role removed: the approver applies; requester separation stays.
CREATE OR REPLACE FUNCTION public.marketplace_request_apply(p_id uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.marketplace_requests%ROWTYPE; rel public.marketplace_releases%ROWTYPE; c jsonb; k text; old jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace requests: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.marketplace_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status <> 'approved' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved request can be applied.')); END IF;
  IF r.requested_by = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not apply an own request.')); END IF;
  IF r.action = 'rollback' THEN
    SELECT * INTO rel FROM public.marketplace_releases WHERE id = r.release_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The rollback target release does not exist.')); END IF;
    IF rel.card_key <> r.card_key THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'invalid', 'message', 'The release belongs to another part.')))); END IF;
    c := public.marketplace_release_compatible(rel.id);
    IF NOT coalesce((c ->> 'compatible')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'incompatible', 'message', c -> 'reasons'))));
    END IF;
    IF rel.settings_snapshot IS NOT NULL THEN
      FOR k IN SELECT jsonb_object_keys(rel.settings_snapshot) LOOP
        IF NOT public.marketplace_snapshot_key_allowed(k) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'invalid', 'message', 'The snapshot holds a key a card cannot own: ' || k))));
        END IF;
        FOR old IN SELECT s.value FROM public.settings s WHERE s.key = k LOOP
          UPDATE public.settings SET value = rel.settings_snapshot -> k, updated_by = a, updated_at = clock_timestamp() WHERE key = k;
          PERFORM public.log_audit_write('marketplace_rollback_setting', 'setting', k, old, rel.settings_snapshot -> k, r.decision_reason);
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  UPDATE public.marketplace_requests SET status = 'applied', applied_by = a, applied_at = now(), row_version = row_version + 1 WHERE id = p_id;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.requested_by, 'in_app', 'assignment_request', left('Marketplace: request applied', 200),
    left('Your request to ' || r.action || ' ' || r.card_key || ' was applied.', 2000), '/admin/settings/screens/marketplace-approvals');
  PERFORM public.log_audit_write('marketplace_applied', 'marketplace_request', p_id::text,
    jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'applied', 'action', r.action, 'card_key', r.card_key, 'release_id', r.release_id),
    r.decision_reason);
  RETURN jsonb_build_object('id', p_id, 'status', 'applied', 'row_version', r.row_version + 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['marketplace_payments_json()', 'marketplace_payments_webhook_json()',
    'admin_save_marketplace_payments(jsonb,text,integer)',
    'admin_delete_marketplace_setting(text,text,integer)',
    'marketplace_payment_checkout_create(text,text,integer,text)',
    'marketplace_payment_checkout_attach(uuid,text,text)',
    'marketplace_payment_event_apply(text,text,text,text,text,text,integer,text)',
    'marketplace_payment_entitled(text)', 'marketplace_payment_checkouts_json()',
    'marketplace_request_apply(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
