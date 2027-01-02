-- 202701021234_custom_webhooks_completion (packages 6 Custom / 9 Webhooks): full-delete lifecycle,
-- cursor-paginated delivery log, test-connection target door. OFF by default; sealed secrets
-- only (never returned, never env); FORCE RLS on the outbound tables; deliveries stay the
-- outbox/DLQ log (queued -> sent/dead, requeue), dedupe UNIQUE(destination_id, notification_id).
-- Mirror: db/sql/202701021234_custom_webhooks_completion.sql (kept byte-identical).
-- OFF by default at the table too: a destination row is inactive unless activated after a test.
ALTER TABLE public.outbound_destinations ALTER COLUMN active SET DEFAULT false;

-- FORCE RLS with a definer-only policy: these tables are read/written only
-- through SECURITY DEFINER doors (rls-allowlist reason), so the policy names
-- the definer/reset roles; FORCE without a policy would close the tables to
-- the definer owner itself and break every outbound door.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_destinations', 'outbound_deliveries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO %s TO sham_app, pmis_app
  USING (true) WITH CHECK (true)', t,
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
        WHERE rolname IN ('sham_definer', 'sham_definer', 'sham_reset_owner', 'sham_reset_owner')));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION admin_outbound_destination_test_target(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('kind', cur.kind, 'target', cur.target, 'events', cur.events,
    'registers', coalesce(cur.registers, '{}'::text[]), 'active', cur.active, 'secret_enc', cur.secret_enc);
END
$$;

CREATE OR REPLACE FUNCTION admin_delete_outbound_destination(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.outbound_deliveries WHERE destination_id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.outbound_destinations WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_destination_delete', 'outbound_destination', p_id::text,
    jsonb_build_object('kind', cur.kind, 'label', cur.label, 'deliveries_deleted', n),
    jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id, 'deliveries_deleted', n);
END
$$;

CREATE OR REPLACE FUNCTION admin_delete_custom_channel(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  DELETE FROM public.outbound_deliveries WHERE destination_id IN
    (SELECT id FROM public.outbound_destinations WHERE kind = p_key);
  DELETE FROM public.outbound_destinations WHERE kind = p_key;
  DELETE FROM public.outbound_channels WHERE channel = p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('outbound_custom_channel_delete', 'outbound_channel', p_key,
    NULL, jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'key', p_key);
END
$$;

CREATE OR REPLACE FUNCTION admin_outbound_deliveries_page(p_limit integer, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 200); rows jsonb; nxt text; tot bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_cursor IS NOT NULL AND p_cursor !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT count(*) INTO tot FROM public.outbound_deliveries;
  SELECT coalesce(jsonb_agg(r ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT l.id, d.label AS destination, d.kind, l.event, l.status, l.attempts, l.last_status,
           l.last_error, l.created_at, l.sent_at, l.channel, l.provider_message_id, l.held_since
      FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     WHERE p_cursor IS NULL OR (l.created_at, l.id) < (
       SELECT c.created_at, c.id FROM public.outbound_deliveries c WHERE c.id = p_cursor::uuid)
     ORDER BY l.created_at DESC, l.id DESC LIMIT lim) r;
  SELECT r ->> 'id' INTO nxt FROM jsonb_array_elements(rows) r
   ORDER BY (r ->> 'created_at')::timestamptz ASC LIMIT 1;
  RETURN jsonb_build_object('items', rows,
    'next_cursor', CASE WHEN jsonb_array_length(rows) = lim THEN nxt ELSE NULL END,
    'total', tot);
END
$$;

CREATE OR REPLACE FUNCTION admin_custom_channel_test_target(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur record; -- outbound_channels is created by a later-sorting migration; record keeps fresh-install order valid
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_key !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('channel', cur.channel, 'enabled', cur.enabled,
    'definition', cur.definition, 'sender', cur.sender, 'templates', cur.templates,
    'max_attempts', cur.max_attempts, 'backoff_minutes', cur.backoff_minutes,
    'secret_enc', cur.secret_enc);
END
$$;

REVOKE ALL ON FUNCTION admin_custom_channel_test_target(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_outbound_destination_test_target(uuid),
  admin_delete_outbound_destination(uuid, text), admin_delete_custom_channel(text, text),
  admin_outbound_deliveries_page(integer, text) FROM PUBLIC;

-- The application roles execute the doors; the door bodies are the gate.
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'sham_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['admin_outbound_destination_test_target(uuid)', 'admin_delete_outbound_destination(uuid, text)', 'admin_delete_custom_channel(text, text)', 'admin_outbound_deliveries_page(integer, text)', 'admin_custom_channel_test_target(text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
