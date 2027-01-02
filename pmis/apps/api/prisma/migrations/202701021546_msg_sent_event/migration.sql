-- 202701021546_msg_sent_event (MSG-1 GAP-6): outbound webhook event(s) message_sent in the existing outbound engine (D8). No new table, queue, signing, log, key or RLS.
-- Off unless the outbound switch is on AND a destination lists the event. The list of kinds is read from the live function and the new kind(s) added, so
-- kinds added by other changes are kept. The payload carries ids, a time and a link path only: no names, no text, no phone numbers. A failure here never
-- blocks the write that fired it.
DO $$
DECLARE k text[]; x text;
BEGIN
  k := public.outbound_event_kinds();
  FOREACH x IN ARRAY ARRAY['message_sent'] LOOP
    IF NOT (x = ANY (k)) THEN k := k || x; END IF;
  END LOOP;
  EXECUTE format('CREATE OR REPLACE FUNCTION public.outbound_event_kinds() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS %L',
                 'SELECT ' || quote_literal(k::text) || '::text[]');
END $$;

CREATE OR REPLACE FUNCTION msg_sent_event_outbound() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  ev := 'message_sent';
  BEGIN
    pl := jsonb_build_object('event', ev, 'message_id', NEW.id, 'thread_id', NEW.thread_id, 'at', clock_timestamp(), 'link', '/connect/chat/' || NEW.thread_id::text);
    FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND ev = ANY (events) LOOP
      INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, ev, gen_random_uuid(), pl) RETURNING id INTO did;
      IF d.kind = 'email' THEN
        PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, ev, ev || E'\n/connect/chat',
          'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
        UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END $$;
ALTER FUNCTION msg_sent_event_outbound() OWNER TO sham_definer;
REVOKE ALL ON FUNCTION msg_sent_event_outbound() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg_sent_event_outbound() TO sham_definer;
DROP TRIGGER IF EXISTS z_outbound_msg_sent_event ON public.messages;
CREATE TRIGGER z_outbound_msg_sent_event AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION msg_sent_event_outbound();
