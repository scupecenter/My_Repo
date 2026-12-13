-- 9405_record_event_webhooks_array_append (contract 0.15.9405; was 5068): the record-event trigger builds its event list with array_append.
-- Mirror: db/sql/9405_record_event_webhooks_array_append.sql (kept byte-identical).
--
-- 0860 wrote `ev := ev || 'record_created'`. For || with one array side and one untyped literal, PostgreSQL resolves the literal as an
-- array, so the first register-record insert with the master switch on dies with malformed array literal. The path stayed hidden because
-- the switch is off by default and the API job was red at migration level until 0852/0863 were fixed. array_append is typed and safe.
-- Numbered above 1601 and 8108 on purpose: both of those patch outbound_on_register_record() in place (they look for an anchor line and add
-- risk_raised / risk_changed (1601) and record_rejected (8108)). This file rewrites the whole function, so it carries both additions in the
-- typed array_append form; run before them it would remove the anchors they search for and the fresh-database build would stop at 8108.
-- Run after them it keeps their kinds. They stay idempotent (each skips when its kind is already present).
-- No table, permission key, role or grant: CREATE OR REPLACE keeps the function's owner and grants.
CREATE OR REPLACE FUNCTION outbound_on_register_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text[] := '{}'; k text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.supersedes_id IS NULL THEN ev := array_append(ev, 'record_created'); END IF;
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN ev := array_append(ev, 'record_status_changed'); END IF;
    IF NEW.state = 'rejected' AND OLD.state IS DISTINCT FROM NEW.state THEN ev := array_append(ev, 'record_rejected'); END IF;
    IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN ev := array_append(ev, 'record_approved'); END IF;
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN ev := array_append(ev, 'record_deleted'); END IF;
  END IF;
  IF NEW.register_key = 'risks' THEN IF TG_OP = 'INSERT' THEN ev := array_append(ev, (CASE WHEN NEW.supersedes_id IS NULL THEN 'risk_raised' ELSE 'risk_changed' END)); ELSIF OLD.state IS DISTINCT FROM NEW.state THEN ev := array_append(ev, 'risk_changed'); END IF; END IF;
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
            'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did, 'register_key', NEW.register_key, 'record_id', NEW.id));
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
