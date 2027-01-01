-- 5066_chat_webhook (contract 0.15.2785, N-094 safest default): a Slack or Teams incoming-webhook destination in the existing outbound engine (D8, 0613; 0860).
-- Mirror: db/sql/5066_chat_webhook.sql (kept identical).
--
-- What it adds: one destination kind `chat`. Its URL is the secret, so it is stored encrypted in secret_enc (same key and authenticated data as a webhook secret);
-- `target` holds only the host with a masked path. It may listen only to `approval_due` and `sla_escalation`. The message is the in-app notice title, nothing else.
-- What it does not add: no table, no permission key, no role, no widening of any grant. Same switch, same disable_export lock, same queue, log and audit as 0613.
-- SMS and calendar sync are not built.

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.outbound_destinations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ 'kind' LOOP
    EXECUTE format('ALTER TABLE public.outbound_destinations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_chk CHECK (kind IN ('webhook', 'email', 'chat'));
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_webhook_url_chk CHECK (kind <> 'webhook' OR target ~ '^https://[^/[:space:]]+');
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_secret_chk CHECK (kind NOT IN ('webhook', 'chat') OR secret_enc IS NOT NULL);
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_chat_events_chk CHECK (kind <> 'chat' OR events <@ ARRAY['approval_due', 'sla_escalation']::text[]);

CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted',
               'approval_due', 'sla_escalation']::text[]
$$;

-- Same body as 0860. Changes: kind chat is accepted; a chat destination may list only approval_due and sla_escalation, and no other kind may list them.
DROP FUNCTION IF EXISTS admin_save_outbound_destination(uuid, text, text, text, text, text[], boolean, text, text[]);
CREATE OR REPLACE FUNCTION admin_save_outbound_destination(p_id uuid, p_kind text, p_label text, p_target text, p_secret_enc text, p_events text[],
  p_active boolean, p_reason text, p_registers text[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; cur public.outbound_destinations; before jsonb; after jsonb; ev text[]; rg text[]; tgt text := btrim(coalesce(p_target, ''));
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF FOUND AND p_kind IS DISTINCT FROM cur.kind THEN
    errs := errs || public.reg_err_item('/kind', 'immutable', 'The kind of a destination cannot change.');
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('webhook', 'email', 'chat') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'webhook, email or chat.'); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  IF p_kind IN ('webhook', 'chat') AND tgt !~ '^https://[^/[:space:]]+' THEN errs := errs || public.reg_err_item('/target', 'invalid', 'An https URL.'); END IF;
  IF p_kind = 'email' AND NOT public.mail_address_ok(lower(tgt)) THEN errs := errs || public.reg_err_item('/target', 'invalid', 'A valid email address.'); END IF;
  IF p_kind = 'webhook' AND p_secret_enc IS NULL AND cur.id IS NULL THEN errs := errs || public.reg_err_item('/secret', 'required', 'A secret is required for a webhook.'); END IF;
  IF p_kind = 'chat' AND p_secret_enc IS NULL AND cur.id IS NULL THEN errs := errs || public.reg_err_item('/target', 'required', 'The chat webhook URL is required.'); END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), '{}') INTO ev FROM unnest(coalesce(p_events, '{}')) e;
  IF cardinality(ev) = 0 OR EXISTS (SELECT 1 FROM unnest(ev) e WHERE e <> ALL (public.outbound_event_kinds())) THEN
    errs := errs || public.reg_err_item('/events', 'invalid', 'One or more of the listed notification kinds.');
  ELSIF p_kind = 'chat' AND EXISTS (SELECT 1 FROM unnest(ev) e WHERE e NOT IN ('approval_due', 'sla_escalation')) THEN
    errs := errs || public.reg_err_item('/events', 'invalid', 'A chat destination takes approval_due and sla_escalation only.');
  ELSIF p_kind IS DISTINCT FROM 'chat' AND EXISTS (SELECT 1 FROM unnest(ev) e WHERE e IN ('approval_due', 'sla_escalation')) THEN
    errs := errs || public.reg_err_item('/events', 'invalid', 'approval_due and sla_escalation are for a chat destination.');
  END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), '{}') INTO rg FROM unnest(coalesce(p_registers, '{}')) e;
  IF EXISTS (SELECT 1 FROM unnest(rg) e WHERE NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = e)) THEN
    errs := errs || public.reg_err_item('/registers', 'invalid', 'Only existing register keys. Leave empty for every register.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.outbound_destinations (id, kind, label, target, secret_enc, events, registers, active, created_by)
    VALUES (p_id, p_kind, btrim(p_label), CASE WHEN p_kind = 'email' THEN lower(tgt) ELSE tgt END, p_secret_enc, ev, rg, coalesce(p_active, true), public.app_actor());
    before := NULL;
  ELSE
    IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
    before := jsonb_build_object('label', cur.label, 'target', cur.target, 'events', cur.events, 'registers', cur.registers, 'active', cur.active, 'secret_changed', false);
    UPDATE public.outbound_destinations SET label = btrim(p_label), target = CASE WHEN p_kind = 'email' THEN lower(tgt) ELSE tgt END,
      secret_enc = coalesce(p_secret_enc, secret_enc), events = ev, registers = rg, active = coalesce(p_active, active), updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id;
  after := jsonb_build_object('kind', cur.kind, 'label', cur.label, 'target', cur.target, 'events', cur.events, 'registers', cur.registers, 'active', cur.active, 'secret_changed', p_secret_enc IS NOT NULL);
  PERFORM public.log_audit_write('outbound_destination_save', 'outbound_destination', p_id::text, before, after, btrim(p_reason));
  RETURN public.outbound_overview_json();
END
$$;

-- The worker door now also returns the kind and takes chat destinations. For a chat destination `url` is the masked display value; the real URL is the decrypted secret_enc.
DROP FUNCTION IF EXISTS outbound_claim(integer);
CREATE OR REPLACE FUNCTION outbound_claim(p_limit integer) RETURNS TABLE (id uuid, destination_id uuid, url text, secret_enc text, payload jsonb, attempts integer, kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT l.id FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     WHERE l.status = 'queued' AND l.next_attempt_at <= now() AND d.kind IN ('webhook', 'chat') AND d.active AND d.archived_at IS NULL
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_destinations d
   WHERE l.id = due.id AND d.id = l.destination_id
  RETURNING l.id, l.destination_id, d.target, d.secret_enc, l.payload, l.attempts, d.kind;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_event_kinds()', 'admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])', 'outbound_claim(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[]) TO pmis_app;
    GRANT EXECUTE ON FUNCTION outbound_claim(integer) TO pmis_app;
  END IF;
END $$;
