-- 2892_call_logged_event (MSG-1 GAP-6): outbound webhook event(s) call_logged in the existing outbound engine (D8). No new table, queue, signing, log, key or RLS.
-- Off unless the outbound switch is on AND a destination lists the event. The list of kinds is read from the live function and the new kind(s) added, so
-- kinds added by other changes are kept. The payload carries ids, a time and a link path only: no names, no text, no phone numbers. A failure here never
-- blocks the write that fired it.
DO $$
DECLARE k text[]; x text;
BEGIN
  k := public.outbound_event_kinds();
  FOREACH x IN ARRAY ARRAY['call_logged'] LOOP
    IF NOT (x = ANY (k)) THEN k := k || x; END IF;
  END LOOP;
  EXECUTE format('CREATE OR REPLACE FUNCTION public.outbound_event_kinds() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS %L',
                 'SELECT ' || quote_literal(k::text) || '::text[]');
END $$;

CREATE OR REPLACE FUNCTION call_logged_event_outbound() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  ev := 'call_logged';
  BEGIN
    pl := jsonb_build_object('event', ev, 'call_id', NEW.id, 'direction', NEW.direction, 'site_id', NEW.site_id, 'at', clock_timestamp(), 'link', '/calls');
    FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND ev = ANY (events) LOOP
      INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, ev, gen_random_uuid(), pl) RETURNING id INTO did;
      IF d.kind = 'email' THEN
        PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, ev, ev || E'\n/calls',
          'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
        UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END $$;
ALTER FUNCTION call_logged_event_outbound() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION call_logged_event_outbound() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION call_logged_event_outbound() TO pmis_definer;
DROP TRIGGER IF EXISTS z_outbound_call_logged_event ON public.call_logs;
CREATE TRIGGER z_outbound_call_logged_event AFTER INSERT ON public.call_logs FOR EACH ROW EXECUTE FUNCTION call_logged_event_outbound();
