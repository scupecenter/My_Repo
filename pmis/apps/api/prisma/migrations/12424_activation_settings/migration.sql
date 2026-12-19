-- 12424_activation_settings (activation quota 4): payment gateway, signed-license vendor key and
-- added languages become Settings (payment.gateway, license.vendor_key, i18n.packs). Secrets are
-- sealed in the API and never returned by these doors. Changed only through
-- admin_save_activation_setting: admin.settings edit, reason, If-Match, audited as
-- activation_setting_update. The stored value carries a version counter incremented on every
-- save (never wall-clock seconds, so two saves inside one second still change If-Match).
-- The audit row never carries a secret: counts and flags only.
-- Mirror: db/sql/12424_activation_settings.sql (kept identical).

CREATE OR REPLACE FUNCTION activation_setting_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF p_key NOT IN ('payment.gateway', 'license.vendor_key', 'i18n.packs') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = p_key;
  RETURN jsonb_build_object(
    'value', coalesce(s.value, '{}'::jsonb),
    'version', coalesce((s.value ->> 'version')::int,
      CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_activation_setting(
  p_key text, p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('payment.gateway', 'license.vendor_key', 'i18n.packs') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES (p_key, '{}'::jsonb, 'Activation setting changed only through admin_save_activation_setting (secret sealed, never returned).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = p_key FOR UPDATE;
  cur := public.activation_setting_json(p_key);
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value || jsonb_build_object('version', v + 1),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = p_key;
  after := public.activation_setting_json(p_key);
  PERFORM public.log_audit_write('activation_setting_update', 'setting', p_key,
    jsonb_build_object('enabled', coalesce((cur -> 'value' ->> 'enabled')::boolean, false)),
    jsonb_build_object('enabled', coalesce((after -> 'value' ->> 'enabled')::boolean, false)),
    btrim(p_reason));
  RETURN after;
END
$$;


-- Activation 33 (invoices/settlement): the checkout reference, idempotency key and
-- settlement state live on the invoice record itself (the one Invoices register; no
-- second payment register or money ledger). These doors are the only writers of those
-- fields; the signed webhook and the status query apply a state exactly once per event.
CREATE OR REPLACE FUNCTION payment_invoice_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record;
BEGIN
  SELECT id, entity_id, site_id, region_id, state, data INTO r
    FROM public.register_records
   WHERE id = p_id AND register_key = 'invoices' AND is_current AND state <> 'voided';
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'entity_id', r.entity_id, 'site_id', r.site_id,
    'region_id', r.region_id, 'record_state', r.state, 'data', coalesce(r.data, '{}'::jsonb));
END
$$;

CREATE OR REPLACE FUNCTION payment_invoice_by_ref_json(p_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.register_records
   WHERE register_key = 'invoices' AND is_current AND state <> 'voided'
     AND data ->> 'gateway_ref' = p_ref
   ORDER BY updated_at DESC LIMIT 1;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  RETURN public.payment_invoice_json(v_id);
END
$$;

CREATE OR REPLACE FUNCTION payment_checkout_record(
  p_invoice_id uuid, p_idempotency text, p_ref text, p_amount_minor bigint,
  p_currency text, p_url text, p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; d jsonb;
BEGIN
  SELECT id, data INTO r FROM public.register_records
   WHERE id = p_invoice_id AND register_key = 'invoices' AND is_current AND state <> 'voided'
   FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  d := coalesce(r.data, '{}'::jsonb);
  IF d ->> 'settlement_state' = 'pending' AND d ? 'gateway_ref' THEN
    RETURN jsonb_build_object('duplicate', true,
      'settlement_state', 'pending',
      'gateway_ref', d ->> 'gateway_ref');
  END IF;
  UPDATE public.register_records SET data = d || jsonb_build_object(
      'gateway_provider', p_provider, 'gateway_ref', p_ref, 'gateway_url', p_url,
      'gateway_idempotency_key', p_idempotency,
      'gateway_amount_minor', p_amount_minor, 'gateway_currency', p_currency,
      'settlement_state', 'pending', 'gateway_checkout_at', now()),
    updated_at = clock_timestamp()
   WHERE id = p_invoice_id;
  PERFORM public.log_audit_write('payment_checkout', 'register_record', p_invoice_id::text,
    jsonb_build_object('settlement_state', d ->> 'settlement_state'),
    jsonb_build_object('settlement_state', 'pending', 'gateway_ref', p_ref,
      'amount_minor', p_amount_minor, 'currency', p_currency),
    'gateway checkout created for invoice');
  RETURN jsonb_build_object('duplicate', false, 'settlement_state', 'pending', 'gateway_ref', p_ref);
END
$$;

CREATE OR REPLACE FUNCTION payment_settlement_apply(
  p_invoice_id uuid, p_ref text, p_state text, p_amount_minor bigint,
  p_currency text, p_source text, p_event_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; d jsonb; v_state text; v_events jsonb;
BEGIN
  IF p_state NOT IN ('pending', 'paid', 'failed', 'cancelled', 'refunded') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT id, data INTO r FROM public.register_records
   WHERE id = p_invoice_id AND register_key = 'invoices' AND is_current AND state <> 'voided'
   FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  d := coalesce(r.data, '{}'::jsonb);
  v_events := coalesce(d -> 'gateway_event_ids', '[]'::jsonb);
  IF p_event_id IS NOT NULL AND v_events @> to_jsonb(p_event_id) THEN
    RETURN jsonb_build_object('duplicate', true,
      'settlement_state', coalesce(d ->> 'settlement_state', 'pending'));
  END IF;
  IF p_ref <> '' AND coalesce(d ->> 'gateway_ref', '') <> p_ref THEN
    v_state := 'exception';
  ELSIF p_amount_minor IS NOT NULL
      AND (d ->> 'gateway_amount_minor')::bigint IS DISTINCT FROM p_amount_minor THEN
    v_state := 'exception';
  ELSIF p_currency IS NOT NULL AND p_currency <> ''
      AND upper(coalesce(d ->> 'gateway_currency', '')) <> upper(p_currency) THEN
    v_state := 'exception';
  ELSIF p_state = 'paid' AND (p_amount_minor IS NULL OR p_currency IS NULL OR p_currency = '') THEN
    -- Paid is never approved without the amount and currency to match the invoice.
    v_state := 'exception';
  ELSE
    v_state := p_state;
  END IF;
  IF d ->> 'settlement_state' = 'paid' AND v_state NOT IN ('paid', 'refunded') THEN
    -- A verified payment never regresses on a later pending/failed/mismatched event;
    -- only a refund moves it, and the event id above is still recorded and audited.
    v_state := 'paid';
  END IF;
  IF p_event_id IS NOT NULL THEN v_events := v_events || to_jsonb(p_event_id); END IF;
  UPDATE public.register_records SET data = d || jsonb_build_object(
      'settlement_state', v_state, 'gateway_event_ids', v_events,
      'settlement_source', p_source, 'settled_at', now())
      || CASE WHEN v_state = 'paid' THEN jsonb_build_object(
           'invoice_state', 'Paid', 'paid_date', current_date::text,
           'payment_ref', coalesce(nullif(p_ref, ''), d ->> 'gateway_ref'))
         WHEN v_state = 'refunded' THEN jsonb_build_object('invoice_state', 'Approved')
         ELSE '{}'::jsonb END,
    updated_at = clock_timestamp()
   WHERE id = p_invoice_id;
  PERFORM public.log_audit_write('payment_settlement', 'register_record', p_invoice_id::text,
    jsonb_build_object('settlement_state', d ->> 'settlement_state'),
    jsonb_build_object('settlement_state', v_state, 'source', p_source,
      'amount_minor', p_amount_minor, 'currency', p_currency),
    'gateway settlement applied');
  RETURN jsonb_build_object('duplicate', false, 'settlement_state', v_state);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['activation_setting_json(text)',
    'admin_save_activation_setting(text,jsonb,text,integer)',
    'payment_invoice_json(uuid)', 'payment_invoice_by_ref_json(text)',
    'payment_checkout_record(uuid,text,text,bigint,text,text,text)',
    'payment_settlement_apply(uuid,text,text,bigint,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
