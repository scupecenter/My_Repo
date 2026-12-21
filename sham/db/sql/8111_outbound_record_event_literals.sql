-- 8111_outbound_record_event_literals: outbound_on_register_record() appended its event names to the text[] `ev` with a bare literal
-- (`ev := ev || 'record_created'`). Postgres reads an unknown-type literal next to an array as an array literal, so with outbound sending on
-- every register-record insert or state change failed with "malformed array literal" (the assignment sits outside the function's own
-- BEGIN/EXCEPTION block, so it aborted the user's write). Every literal is now cast ::text.
--
-- Pure function redefinition (CREATE OR REPLACE keeps the owner and grants): the post-8110 body, i.e. 0860 + the 1601 risk lines + the 8108
-- record_rejected line + the 8110 register_key / record_id context in the email enqueue, with only the casts added. No table, setting,
-- grant, role or contract change. Runs after 8110 (which carries the same body without the casts).
-- Mirror: apps/api/prisma/migrations/8111_outbound_record_event_literals/migration.sql (kept identical).

CREATE OR REPLACE FUNCTION outbound_on_register_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text[] := '{}'; k text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.supersedes_id IS NULL THEN ev := ev || 'record_created'::text; END IF;
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'record_status_changed'::text; END IF; IF NEW.state = 'rejected' AND OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'record_rejected'::text; END IF;
    IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN ev := ev || 'record_approved'::text; END IF;
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN ev := ev || 'record_deleted'::text; END IF;
  END IF;
  IF NEW.register_key = 'risks' THEN IF TG_OP = 'INSERT' THEN ev := ev || (CASE WHEN NEW.supersedes_id IS NULL THEN 'risk_raised' ELSE 'risk_changed' END)::text; ELSIF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'risk_changed'::text; END IF; END IF;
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
