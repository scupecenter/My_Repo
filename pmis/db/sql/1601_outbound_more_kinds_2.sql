-- 1601_outbound_more_kinds_2: R7 add-on. Outbound webhook and email event kinds for safety certificates, alert rules (date approaching, SLA breach) and issue (snag) raised/closed.
--   outbound_event_kinds() is patched in place (same method as 1575) and gains: team_safety_cert, alert_rule, snag_raised, snag_closed, risk_raised, risk_changed.
--   risk_raised / risk_changed are written by the existing outbound trigger on register_records (0860, outbound_on_register_record() patched in place, no new trigger, no recipient logic): a new record of the risks register is risk_raised; a new version or a state change of a risk record is risk_changed. They go only to destinations that list the kind.
--   A destination that lists none of them gets nothing, so nothing changes until someone picks a kind.
-- Mirror: apps/api/prisma/migrations/1601_outbound_more_kinds_2/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; kinds text := 'team_safety_cert,alert_rule,snag_raised,snag_closed,risk_raised,risk_changed'; k text; extra text := '';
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
DECLARE def text; anchor text := 'IF cardinality(ev) = 0 THEN RETURN NEW; END IF;';
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('risk_raised' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'outbound_on_register_record(): the anchor line was not found'; END IF;
    EXECUTE replace(def, anchor,
      'IF NEW.register_key = ''risks'' THEN IF TG_OP = ''INSERT'' THEN ev := ev || (CASE WHEN NEW.supersedes_id IS NULL THEN ''risk_raised'' ELSE ''risk_changed'' END); ELSIF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || ''risk_changed''; END IF; END IF; ' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('outbound_more_kinds_2_applied', 'workflow', NULL, jsonb_build_object('kinds', 'team_safety_cert, alert_rule, snag_raised, snag_closed, risk_raised, risk_changed'),
        'R7 add-on (migration 1601): safety certificate, alert rule, issue and risk notification kinds can be sent to outbound destinations; nothing is sent until a destination picks them.');
