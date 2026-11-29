-- Record-event webhooks (contract 0.15.860): four new event kinds in the existing outbound engine (D8, 0613). No new queue, no new signing, no new log.
-- A destination may also list the registers it wants (empty = every register). The payload carries ids, the register key, the kind, the time and a link path only.
ALTER TABLE outbound_destinations ADD COLUMN IF NOT EXISTS registers text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted']::text[]
$$;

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
    'destinations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'label', d.label, 'target', d.target,
        'has_secret', d.secret_enc IS NOT NULL, 'events', d.events, 'registers', d.registers, 'active', d.active, 'archived_at', d.archived_at,
        'updated_at', d.updated_at,
        'queued', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = 'queued'),
        'dead', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = 'dead'))
        ORDER BY d.archived_at IS NOT NULL, d.created_at) FROM public.outbound_destinations d), '[]'::jsonb));
END
$$;

DROP FUNCTION IF EXISTS admin_save_outbound_destination(uuid, text, text, text, text, text[], boolean, text);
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
  IF p_kind IS NULL OR p_kind NOT IN ('webhook', 'email') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'webhook or email.'); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  IF p_kind = 'webhook' AND tgt !~ '^https://[^/[:space:]]+' THEN errs := errs || public.reg_err_item('/target', 'invalid', 'An https URL.'); END IF;
  IF p_kind = 'email' AND NOT public.mail_address_ok(lower(tgt)) THEN errs := errs || public.reg_err_item('/target', 'invalid', 'A valid email address.'); END IF;
  IF p_kind = 'webhook' AND p_secret_enc IS NULL AND cur.id IS NULL THEN errs := errs || public.reg_err_item('/secret', 'required', 'A secret is required for a webhook.'); END IF;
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

-- The emit point: one trigger on register_records. Nothing happens while sending is off or the export lock is on. A failure here never blocks the user's action.
CREATE OR REPLACE FUNCTION outbound_on_register_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text[] := '{}'; k text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.supersedes_id IS NULL THEN ev := ev || 'record_created'; END IF;
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'record_status_changed'; END IF;
    IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN ev := ev || 'record_approved'; END IF;
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN ev := ev || 'record_deleted'; END IF;
  END IF;
  IF cardinality(ev) = 0 THEN RETURN NEW; END IF;
  BEGIN
    FOREACH k IN ARRAY ev LOOP
      pl := jsonb_build_object('event', k, 'register_key', NEW.register_key, 'record_id', NEW.id, 'entity_id', NEW.entity_id, 'at', clock_timestamp(),
                               'link', '/registers/' || NEW.register_key || '/records/' || NEW.id::text);
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND k = ANY (events) AND (cardinality(registers) = 0 OR NEW.register_key = ANY (registers)) LOOP
        did := NULL;
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, k, gen_random_uuid(), pl) RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left(NEW.register_key || ': ' || k, 200), NEW.register_key || ': ' || k || E'\n' || (pl ->> 'link'),
            'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
      END LOOP;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS z_outbound_record ON register_records;
CREATE TRIGGER z_outbound_record AFTER INSERT OR UPDATE ON register_records FOR EACH ROW EXECUTE FUNCTION outbound_on_register_record();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_event_kinds()', 'outbound_overview_json()',
    'admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])', 'outbound_on_register_record()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON register_records, register_definitions TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[]) TO pmis_app;
  END IF;
END $$;
