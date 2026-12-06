-- 8102_outbound_catalog_complete: the last outbound webhook/email kinds and the default mail kinds.
--   1. outbound_event_kinds() gains record_rejected and gate_passed, completing the catalog next to
--      expiry_radar (1575) and snag_raised (1601). record_rejected is emitted by the existing
--      outbound_on_register_record() trigger when a register record moves into the rejected state.
--      gate_passed joins the catalog so a destination may already choose it; gates are computed
--      (gate_eval) with no stored transition, so its emit point lands with a stored gate event.
--   2. Default email kinds: mail.notification_kinds is seeded with the recommended kinds of
--      mail_kind_catalogue() only while it is still the untouched empty default (never admin-edited).
--      This activates nothing: mail sending and outbound sending stay off until an admin turns them
--      on, and a System Admin may change or clear the list in Settings at any time.
-- Mirror: apps/api/prisma/migrations/8102_outbound_catalog_complete/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; kinds text := 'record_rejected,gate_passed'; k text; extra text := '';
BEGIN
  def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
  FOREACH k IN ARRAY string_to_array(kinds, ',') LOOP
    IF position(quote_literal(k) IN def) = 0 THEN extra := extra || ', ' || quote_literal(k); END IF;
  END LOOP;
  IF extra <> '' THEN
    IF position(']::text[]' IN def) = 0 THEN RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
    EXECUTE replace(def, ']::text[]', extra || ']::text[]');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := 'IF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || ''record_status_changed''; END IF;';
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('record_rejected' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'outbound_on_register_record(): the state-change anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' IF NEW.state = ''rejected'' AND OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || ''record_rejected''; END IF;');
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('mail.notification_kinds',
        coalesce((SELECT jsonb_agg(c ->> 'kind' ORDER BY c ->> 'kind')
                  FROM jsonb_array_elements(public.mail_kind_catalogue()) c
                  WHERE (c ->> 'recommended')::boolean), '[]'::jsonb),
        'Notification kinds that are also sent by mail to the recipient. Security alerts are mailed by their own rule.',
        now())
ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_at = now()
  WHERE public.settings.value = '[]'::jsonb AND public.settings.updated_by IS NULL;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('outbound_catalog_complete_applied', 'workflow', NULL,
        jsonb_build_object('kinds', 'record_rejected, gate_passed', 'mail_kinds_default', 'recommended'),
        'Migration 8102: record_rejected and gate_passed join the outbound catalog; default mail kinds seeded from the recommended list. Sending stays off until an admin turns it on.');
