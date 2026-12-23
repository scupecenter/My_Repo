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
  IF p_key NOT IN ('payment.gateway', 'license.vendor_key', 'i18n.packs', 'voice.meeting') THEN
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
  IF p_key NOT IN ('payment.gateway', 'license.vendor_key', 'i18n.packs', 'voice.meeting') THEN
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
-- Settlement and alert audit rows are also written from the gateway webhook, where
-- there is no signed-in actor: log_audit_write refuses those, so payment system
-- events insert directly with the actor when present and NULL for the webhook.
CREATE OR REPLACE FUNCTION payment_audit_write(
  p_action text, p_entity_id text, p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES (p_action, 'register_record', left(p_entity_id, 200), p_before, p_after,
    left(p_reason, 2000), public.app_actor());
END
$$;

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
  IF p_state NOT IN ('pending', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded') THEN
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
  ELSIF p_amount_minor IS NOT NULL AND p_state = 'partially_refunded'
      AND (p_amount_minor <= 0
        OR p_amount_minor > (d ->> 'gateway_amount_minor')::bigint) THEN
    v_state := 'exception';
  ELSIF p_amount_minor IS NOT NULL AND p_state <> 'partially_refunded'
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
  IF d ->> 'settlement_state' IN ('paid', 'partially_refunded')
      AND v_state NOT IN ('paid', 'refunded', 'partially_refunded') THEN
    -- A verified payment never regresses on a later pending/failed/mismatched event;
    -- only a refund moves it, and the event id above is still recorded and audited.
    v_state := d ->> 'settlement_state';
  END IF;
  IF p_event_id IS NOT NULL THEN v_events := v_events || to_jsonb(p_event_id); END IF;
  UPDATE public.register_records SET data = d || jsonb_build_object(
      'settlement_state', v_state, 'gateway_event_ids', v_events,
      'settlement_source', p_source, 'settled_at', now())
      || CASE WHEN v_state = 'paid' THEN jsonb_build_object(
           'invoice_state', 'Paid', 'paid_date', current_date::text,
           'payment_ref', coalesce(nullif(p_ref, ''), d ->> 'gateway_ref'))
         WHEN v_state = 'refunded' THEN jsonb_build_object('invoice_state', 'Approved')
         WHEN v_state = 'partially_refunded' THEN jsonb_build_object(
           'invoice_state', 'Paid', 'refunded_amount_minor', p_amount_minor)
         ELSE '{}'::jsonb END,
    updated_at = clock_timestamp()
   WHERE id = p_invoice_id;
  PERFORM public.payment_audit_write('payment_settlement', p_invoice_id::text,
    jsonb_build_object('settlement_state', d ->> 'settlement_state'),
    jsonb_build_object('settlement_state', v_state, 'source', p_source,
      'amount_minor', p_amount_minor, 'currency', p_currency),
    'gateway settlement applied');
  -- Failure and settlement-mismatch alerts to the System Admins, once per
  -- transition into the bad state (duplicate events returned above).
  IF v_state IN ('failed', 'exception')
      AND coalesce(d ->> 'settlement_state', '') <> v_state THEN
    PERFORM public.reg_notify_admins(
      CASE WHEN v_state = 'failed' THEN 'payment_failed'
           ELSE 'payment_settlement_exception' END,
      CASE WHEN v_state = 'failed' THEN 'Payment failed'
           ELSE 'Payment settlement mismatch' END,
      'Gateway settlement for this invoice is ' || v_state || ' (source '
      || p_source || ', amount ' || coalesce(p_amount_minor::text, 'unknown')
      || ' ' || coalesce(p_currency, '') || '). Amount, currency and state are '
      || 'matched on the server; check the gateway before re-checking out.',
      p_invoice_id);
  END IF;
  RETURN jsonb_build_object('duplicate', false, 'settlement_state', v_state);
END
$$;

-- SEC27-20261221-01 (secure payment, on top of activation 33/50): each gateway and
-- environment is a separate Settings slot; the checkout records its slot and 3D
-- Secure policy on the invoice, refunds and cancellations are validated state
-- transitions with actor, reason and audit, and failures / settlement mismatches
-- alert the System Admins through the central notifications. Card data is never
-- accepted or stored anywhere in these doors.
CREATE OR REPLACE FUNCTION payment_checkout_record(
  p_invoice_id uuid, p_idempotency text, p_ref text, p_amount_minor bigint,
  p_currency text, p_url text, p_provider text, p_environment text,
  p_three_d_secure text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; d jsonb;
BEGIN
  IF p_environment NOT IN ('test', 'production')
      OR p_three_d_secure NOT IN ('off', 'when_supported', 'required') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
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
      'gateway_provider', p_provider, 'gateway_environment', p_environment,
      'gateway_ref', p_ref, 'gateway_url', p_url,
      'gateway_idempotency_key', p_idempotency,
      'gateway_amount_minor', p_amount_minor, 'gateway_currency', p_currency,
      'three_d_secure', p_three_d_secure, 'refunded_amount_minor', 0,
      'settlement_state', 'pending', 'gateway_checkout_at', now()),
    updated_at = clock_timestamp()
   WHERE id = p_invoice_id;
  PERFORM public.log_audit_write('payment_checkout', 'register_record', p_invoice_id::text,
    jsonb_build_object('settlement_state', d ->> 'settlement_state'),
    jsonb_build_object('settlement_state', 'pending', 'gateway_ref', p_ref,
      'provider', p_provider, 'environment', p_environment,
      'three_d_secure', p_three_d_secure,
      'amount_minor', p_amount_minor, 'currency', p_currency),
    'gateway checkout created for invoice');
  RETURN jsonb_build_object('duplicate', false, 'settlement_state', 'pending', 'gateway_ref', p_ref);
END
$$;

-- Refund / cancel initiated from Settings: the only writer of those transitions.
-- Refund accumulates partial refunds and can never exceed the settled amount;
-- cancel only ever closes a pending checkout. Both audit actor and reason and
-- alert the System Admins. Permission and step-up are enforced in the API door.
CREATE OR REPLACE FUNCTION payment_action_record(
  p_invoice_id uuid, p_action text, p_amount_minor bigint,
  p_currency text, p_reason text, p_provider_ref text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; d jsonb; v_total bigint; v_already bigint; v_refunded bigint; v_state text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_action NOT IN ('refund', 'cancel') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT id, data INTO r FROM public.register_records
   WHERE id = p_invoice_id AND register_key = 'invoices' AND is_current AND state <> 'voided'
   FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  d := coalesce(r.data, '{}'::jsonb);
  IF upper(coalesce(d ->> 'gateway_currency', '')) <> upper(coalesce(p_currency, '')) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF p_action = 'refund' THEN
    IF d ->> 'settlement_state' NOT IN ('paid', 'partially_refunded') THEN
      PERFORM public.wf_err('validation_failed');
    END IF;
    v_total := (d ->> 'gateway_amount_minor')::bigint;
    v_already := coalesce((d ->> 'refunded_amount_minor')::bigint, 0);
    IF p_amount_minor IS NULL OR p_amount_minor <= 0
        OR v_already + p_amount_minor > v_total THEN
      PERFORM public.wf_err('validation_failed');
    END IF;
    v_refunded := v_already + p_amount_minor;
    v_state := CASE WHEN v_refunded = v_total THEN 'refunded' ELSE 'partially_refunded' END;
    UPDATE public.register_records SET data = d || jsonb_build_object(
        'settlement_state', v_state, 'refunded_amount_minor', v_refunded,
        'last_refund_ref', p_provider_ref, 'last_refund_at', now(),
        'last_refund_reason', btrim(p_reason), 'settlement_source', 'refund')
        || CASE WHEN v_state = 'refunded'
             THEN jsonb_build_object('invoice_state', 'Approved')
             ELSE jsonb_build_object('invoice_state', 'Paid') END,
      updated_at = clock_timestamp()
     WHERE id = p_invoice_id;
    PERFORM public.log_audit_write('payment_refund', 'register_record', p_invoice_id::text,
      jsonb_build_object('settlement_state', d ->> 'settlement_state',
        'refunded_amount_minor', v_already),
      jsonb_build_object('settlement_state', v_state,
        'refunded_amount_minor', v_refunded, 'amount_minor', p_amount_minor,
        'currency', p_currency, 'provider_ref', p_provider_ref),
      btrim(p_reason));
    PERFORM public.reg_notify_admins('payment_refunded', 'Payment refunded',
      'Invoice payment refunded: ' || p_amount_minor::text || ' minor units '
      || upper(p_currency) || ' (' || v_state || '). Reason: ' || btrim(p_reason),
      p_invoice_id);
    RETURN jsonb_build_object('settlement_state', v_state,
      'refunded_amount_minor', v_refunded);
  END IF;
  IF d ->> 'settlement_state' <> 'pending' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.register_records SET data = d || jsonb_build_object(
      'settlement_state', 'cancelled', 'cancelled_at', now(),
      'cancel_reason', btrim(p_reason), 'settlement_source', 'cancel'),
    updated_at = clock_timestamp()
   WHERE id = p_invoice_id;
  PERFORM public.log_audit_write('payment_cancel', 'register_record', p_invoice_id::text,
    jsonb_build_object('settlement_state', d ->> 'settlement_state'),
    jsonb_build_object('settlement_state', 'cancelled', 'provider_ref', p_provider_ref),
    btrim(p_reason));
  PERFORM public.reg_notify_admins('payment_cancelled', 'Payment checkout cancelled',
    'A pending payment checkout was cancelled. Reason: ' || btrim(p_reason),
    p_invoice_id);
  RETURN jsonb_build_object('settlement_state', 'cancelled');
END
$$;

-- Failure / mismatch alert: central notification to every System Admin plus an
-- audit row. With an invoice the notification links to its register record;
-- without one it links to the payment settings screen.
CREATE OR REPLACE FUNCTION payment_alert_record(
  p_invoice_id uuid, p_kind text, p_title text, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE u uuid;
BEGIN
  IF p_kind NOT LIKE 'payment\_%' THEN PERFORM public.wf_err('validation_failed'); END IF;
  PERFORM public.payment_audit_write(p_kind,
    coalesce(p_invoice_id::text, 'payment.gateway'),
    '{}'::jsonb, jsonb_build_object('title', p_title), p_body);
  IF p_invoice_id IS NOT NULL THEN
    PERFORM public.reg_notify_admins(p_kind, p_title, p_body, p_invoice_id);
  ELSE
    FOR u IN SELECT DISTINCT gm.user_id FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
      JOIN public.users x ON x.id = gm.user_id AND x.status = 'active'
        AND NOT x.is_break_glass LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', p_kind, p_title, p_body, '/admin/settings/data/activation');
    END LOOP;
  END IF;
  RETURN jsonb_build_object('alerted', true, 'kind', p_kind);
END
$$;


-- Meeting voice transcript storage (item 21): store_transcript and retention_days in
-- Settings (voice.meeting) govern these lines. One row per caption line on its meeting;
-- only a meeting participant writes or reads, through the two doors below, and every
-- door call first purges lines older than the retention the admin set. The audit row
-- carries lengths only, never the text.
CREATE TABLE public.connect_meeting_voice_transcripts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id      uuid NOT NULL REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  author_id       uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  body            text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  language        text CHECK (language IS NULL OR char_length(language) <= 35),
  translated_body text CHECK (translated_body IS NULL OR char_length(btrim(translated_body)) BETWEEN 1 AND 5000),
  target_language text CHECK (target_language IS NULL OR char_length(target_language) <= 35),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_voice_transcripts_meeting
  ON public.connect_meeting_voice_transcripts (meeting_id, created_at);
CREATE INDEX meeting_voice_transcripts_created
  ON public.connect_meeting_voice_transcripts (created_at);

ALTER TABLE public.connect_meeting_voice_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_meeting_voice_transcripts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_meeting_voice_transcripts FOR SELECT USING (
  public.app_is_seeding()
  OR public.meeting_is_participant(meeting_id));
CREATE POLICY rls_seed_write ON public.connect_meeting_voice_transcripts FOR ALL
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.meeting_voice_transcript_record(
  p_meeting uuid, p_body text, p_language text, p_translated text,
  p_target text, p_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid; v_at timestamptz;
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Only a meeting participant stores its transcript.'));
  END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 5000 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  DELETE FROM public.connect_meeting_voice_transcripts
   WHERE created_at < now() - make_interval(days => greatest(coalesce(p_retention_days, 30), 1));
  INSERT INTO public.connect_meeting_voice_transcripts
    (meeting_id, author_id, body, language, translated_body, target_language)
  VALUES (p_meeting, public.app_actor(), btrim(p_body), NULLIF(btrim(coalesce(p_language, '')), ''),
    NULLIF(btrim(coalesce(p_translated, '')), ''), NULLIF(btrim(coalesce(p_target, '')), ''))
  RETURNING id, created_at INTO v_id, v_at;
  PERFORM public.log_audit_write('meeting_voice_transcript', 'meeting', p_meeting::text,
    NULL, jsonb_build_object('body_len', char_length(btrim(p_body)),
      'translated_len', char_length(coalesce(btrim(p_translated), ''))), NULL);
  RETURN jsonb_build_object('id', v_id, 'meeting_id', p_meeting, 'created_at', v_at);
END
$$;

CREATE OR REPLACE FUNCTION public.meeting_voice_transcript_list(
  p_meeting uuid, p_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Only a meeting participant reads its transcript.'));
  END IF;
  DELETE FROM public.connect_meeting_voice_transcripts
   WHERE created_at < now() - make_interval(days => greatest(coalesce(p_retention_days, 30), 1));
  SELECT coalesce(jsonb_agg(x ORDER BY x_created_at, x_id), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id', id, 'body', body, 'language', language,
      'translated_body', translated_body, 'target_language', target_language,
      'author_id', author_id, 'created_at', created_at) AS x,
      created_at AS x_created_at, id AS x_id
    FROM public.connect_meeting_voice_transcripts
    WHERE meeting_id = p_meeting
    ORDER BY created_at DESC, id DESC LIMIT 500
  ) recent;
  RETURN jsonb_build_object('meeting_id', p_meeting, 'items', items);
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_meeting_voice_transcripts TO pmis_definer;

-- Data reset plan: connect_meeting_voice_transcripts is KEEP like its connect_meetings
-- sibling (2120 pattern); without a row the coverage guard refuses any reset.
DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_meeting_voice_transcripts' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'connect_meeting_voice_transcripts',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_meeting_voice_transcripts TO pmis_reset_owner;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['activation_setting_json(text)',
    'admin_save_activation_setting(text,jsonb,text,integer)',
    'payment_invoice_json(uuid)', 'payment_invoice_by_ref_json(text)',
    'payment_checkout_record(uuid,text,text,bigint,text,text,text)',
    'payment_checkout_record(uuid,text,text,bigint,text,text,text,text,text)',
    'payment_settlement_apply(uuid,text,text,bigint,text,text,text)',
    'payment_action_record(uuid,text,bigint,text,text,text)',
    'payment_alert_record(uuid,text,text,text)',
    'payment_audit_write(text,text,jsonb,jsonb,text)',
    'meeting_voice_transcript_record(uuid,text,text,text,text,integer)',
    'meeting_voice_transcript_list(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- The payment notification kinds join the mail catalogue (nothing is mailed until
-- an admin lists a kind), the same idempotent append meetings 2120 uses.
DO $$
DECLARE def text; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['payment_failed', 'payment_settlement_exception',
    'payment_refunded', 'payment_cancelled'] LOOP
    def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
    IF position(quote_literal(k) IN def) = 0 THEN
      IF def !~ '\n\s*\]\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
      def := regexp_replace(def, '(\n\s*)\]\) WITH ORDINALITY',
        ',\1  ' || quote_literal(k) || '\1]) WITH ORDINALITY');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
