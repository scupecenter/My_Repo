-- 1601_outbound_more_kinds_2: R7 add-on. Outbound webhook and email event kinds for safety certificates, alert rules (date approaching, SLA breach) and issue (snag) raised/closed.
--   outbound_event_kinds() is patched in place (same method as 1575) and gains: team_safety_cert, alert_rule, snag_raised, snag_closed.
--   Risk records have no notification kind; a risk raised or changed is sent with record_created / record_status_changed and the register filter "risks" (0860).
--   A destination that lists none of them gets nothing, so nothing changes until someone picks a kind.
-- Mirror: apps/api/prisma/migrations/1601_outbound_more_kinds_2/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; kinds text := 'team_safety_cert,alert_rule,snag_raised,snag_closed'; k text; extra text := '';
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('outbound_more_kinds_2_applied', 'workflow', NULL, jsonb_build_object('kinds', 'team_safety_cert, alert_rule, snag_raised, snag_closed'),
        'R7 add-on (migration 1601): safety certificate, alert rule and issue raised/closed notification kinds can be sent to outbound destinations; nothing is sent until a destination picks them.');
