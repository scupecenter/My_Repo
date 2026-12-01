-- 1575_outbound_more_kinds: R7 (REN-1b) outbound webhook and email event kinds for SLA, expiry and due dates. Ahmed approved 2026-12-01 16:31:13; design = Instinct as tech lead. No new queue, signing or log: the existing outbound engine (0612, 0860).
--   outbound_event_kinds() is patched in place and gains: sla_not_started, sla_missing_attachment, sla_escalation, sla_near_max, sla_exceeded, sla_record_breach, sla_record_warning, sla_record_overdue, sla_task_warning, sla_task_overdue, due_date, expiry_radar.
--   A destination chooses them like the older kinds (Settings > Integrations > Outbound); a destination that lists none of them gets nothing, so this changes nothing until someone picks a kind. The payload is the existing one (kind, notification title, link, time).
-- Mirror: apps/api/prisma/migrations/1575_outbound_more_kinds/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; kinds text := 'sla_not_started,sla_missing_attachment,sla_escalation,sla_near_max,sla_exceeded,sla_record_breach,sla_record_warning,sla_record_overdue,sla_task_warning,sla_task_overdue,due_date,expiry_radar'; k text; extra text := '';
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
VALUES ('outbound_more_kinds_applied', 'workflow', NULL, jsonb_build_object('kinds', 'sla_not_started, sla_missing_attachment, sla_escalation, sla_near_max, sla_exceeded, sla_record_breach, sla_record_warning, sla_record_overdue, sla_task_warning, sla_task_overdue, due_date, expiry_radar'),
        'R7 (migration 1575): SLA, expiry and due date notification kinds can be sent to outbound webhook and email destinations; nothing is sent until a destination picks them.');
