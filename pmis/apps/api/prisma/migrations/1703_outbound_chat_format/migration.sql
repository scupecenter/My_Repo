-- 1703_outbound_chat_format (contract 0.15.1822, N-094): a webhook destination may speak the Slack or Microsoft Teams incoming-webhook format.
-- Mirror: apps/api/prisma/migrations/1703_outbound_chat_format/migration.sql (kept byte-identical).
--
-- Why: the signed webhook posts its own JSON; Slack and Teams reject that shape. A destination now has a `format`: 'signed' (as before), 'slack' or 'teams'.
-- A chat destination posts {"text": "..."} only: the notice title and its kind, never the body, an amount, a recipient or a link. The incoming-webhook URL is
-- itself the credential, so the API stores it encrypted in secret_enc (existing key, destination id as authenticated data) and `target` keeps only the host for
-- display. The overview never returns the URL. Same switch (integrations.outbound_enabled, off by default), same notice kinds, same audit, same lock.
--   Column: outbound_destinations.format. No new table, role or permission key.
--   Doors changed: admin_save_outbound_destination (new last argument p_format), outbound_overview_json (+format), outbound_claim (+format).

ALTER TABLE outbound_destinations ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'signed';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'outbound_destinations_format_check') THEN
    ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_format_check CHECK (format IN ('signed', 'slack', 'teams') AND (kind = 'webhook' OR format = 'signed'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION outbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'integrations.outbound_enabled';
  RETURN jsonb_build_object(
    'enabled', coalesce(s.value #>> '{}', 'false') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'event_kinds', to_jsonb(public.outbound_event_kinds()),
    'register_keys', coalesce((SELECT jsonb_agg(r.register_key ORDER BY r.sort_order, r.register_key) FROM public.register_definitions r WHERE r.is_active), '[]'::jsonb),
    'destinations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'format', d.format, 'label', d.label, 'target', d.target,
        'has_secret', d.secret_enc IS NOT NULL, 'events', d.events, 'registers', d.registers, 'active', d.active, 'archived_at', d.archived_at,
        'updated_at', d.updated_at,
        'queued', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = 'queued'),
        'dead', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = 'dead'))
        ORDER BY d.archived_at IS NOT NULL, d.created_at) FROM public.outbound_destinations d), '[]'::jsonb));
END
$$;

-- p_target for a chat format is the display host the API derived from the URL; the URL itself arrives only as p_secret_enc.
DROP FUNCTION IF EXISTS admin_save_outbound_destination(uuid, text, text, text, text, text[], boolean, text);
DROP FUNCTION IF EXISTS admin_save_outbound_destination(uuid, text, text, text, text, text[], boolean, text, text[]);
CREATE OR REPLACE FUNCTION admin_save_outbound_destination(p_id uuid, p_kind text, p_label text, p_target text, p_secret_enc text, p_events text[],
  p_active boolean, p_reason text, p_registers text[] DEFAULT '{}', p_format text DEFAULT 'signed') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; cur public.outbound_destinations; before jsonb; after jsonb; ev text[]; rg text[]; tgt text := btrim(coalesce(p_target, '')); fmt text := coalesce(p_format, 'signed');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF FOUND AND p_kind IS DISTINCT FROM cur.kind THEN
    errs := errs || public.reg_err_item('/kind', 'immutable', 'The kind of a destination cannot change.');
  END IF;
  IF FOUND AND fmt IS DISTINCT FROM cur.format THEN
    errs := errs || public.reg_err_item('/format', 'immutable', 'The format of a destination cannot change.');
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('webhook', 'email') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'webhook or email.'); END IF;
  IF fmt NOT IN ('signed', 'slack', 'teams') OR (p_kind = 'email' AND fmt <> 'signed') THEN errs := errs || public.reg_err_item('/format', 'invalid', 'signed, slack or teams (webhook only).'); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  IF p_kind = 'webhook' AND fmt = 'signed' AND tgt !~ '^https://[^/[:space:]]+' THEN errs := errs || public.reg_err_item('/target', 'invalid', 'An https URL.'); END IF;
  IF p_kind = 'webhook' AND fmt <> 'signed' AND tgt !~ '^[a-z0-9.-]+$' THEN errs := errs || public.reg_err_item('/target', 'invalid', 'A host name.'); END IF;
  IF p_kind = 'email' AND NOT public.mail_address_ok(lower(tgt)) THEN errs := errs || public.reg_err_item('/target', 'invalid', 'A valid email address.'); END IF;
  IF p_kind = 'webhook' AND p_secret_enc IS NULL AND cur.id IS NULL THEN errs := errs || public.reg_err_item('/secret', 'required', 'A secret or webhook URL is required.'); END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), '{}') INTO ev FROM unnest(coalesce(p_events, '{}')) e;
  IF cardinality(ev) = 0 OR EXISTS (SELECT 1 FROM unnest(ev) e WHERE e <> ALL (public.outbound_event_kinds())) THEN
    errs := errs || public.reg_err_item('/events', 'invalid', 'One or more of the listed notification kinds.');
  END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), '{}') INTO rg FROM unnest(coalesce(p_registers, '{}')) e;
  IF EXISTS (SELECT 1 FROM unnest(rg) e WHERE NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = e)) THEN
    errs := errs || public.reg_err_item('/registers', 'invalid', 'Only existing register keys. Leave empty for every register.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.outbound_destinations (id, kind, format, label, target, secret_enc, events, registers, active, created_by)
    VALUES (p_id, p_kind, fmt, btrim(p_label), CASE WHEN p_kind = 'email' THEN lower(tgt) ELSE tgt END, p_secret_enc, ev, rg, coalesce(p_active, true), public.app_actor());
    before := NULL;
  ELSE
    IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
    before := jsonb_build_object('label', cur.label, 'target', cur.target, 'events', cur.events, 'registers', cur.registers, 'active', cur.active, 'secret_changed', false);
    UPDATE public.outbound_destinations SET label = btrim(p_label), target = CASE WHEN p_kind = 'email' THEN lower(tgt) ELSE tgt END,
      secret_enc = coalesce(p_secret_enc, secret_enc), events = ev, registers = rg, active = coalesce(p_active, active), updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id;
  after := jsonb_build_object('kind', cur.kind, 'format', cur.format, 'label', cur.label, 'target', cur.target, 'events', cur.events, 'registers', cur.registers, 'active', cur.active, 'secret_changed', p_secret_enc IS NOT NULL);
  PERFORM public.log_audit_write('outbound_destination_save', 'outbound_destination', p_id::text, before, after, btrim(p_reason));
  RETURN public.outbound_overview_json();
END
$$;

DROP FUNCTION IF EXISTS outbound_claim(integer);
CREATE OR REPLACE FUNCTION outbound_claim(p_limit integer) RETURNS TABLE (id uuid, destination_id uuid, url text, secret_enc text, payload jsonb, attempts integer, format text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT l.id FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     WHERE l.status = 'queued' AND l.next_attempt_at <= now() AND d.kind = 'webhook' AND d.active AND d.archived_at IS NULL
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_destinations d
   WHERE l.id = due.id AND d.id = l.destination_id
  RETURNING l.id, l.destination_id, d.target, d.secret_enc, l.payload, l.attempts, d.format;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[],text)', 'outbound_claim(integer)', 'outbound_overview_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[],text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION outbound_claim(integer) TO pmis_app;
  END IF;
END $$;
