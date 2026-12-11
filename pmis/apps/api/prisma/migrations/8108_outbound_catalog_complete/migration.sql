-- 8108_outbound_catalog_complete: the last outbound webhook/email kinds and the default mail kinds.
--   1. outbound_event_kinds() gains record_rejected, record_cancelled and gate_passed, completing the
--      catalog next to expiry_radar (1575) and snag_raised (1601) (A7: record_cancelled is in the API list). Because 5066_chat_webhook
--      re-creates outbound_event_kinds() from its own list and 1575/1601 sort before it, this block also re-adds the 1575 and 1601
--      kinds; every kind already present is skipped, so the order of the PRs does not matter. record_rejected is emitted by the existing
--      outbound_on_register_record() trigger when a register record moves into the rejected state.
--      gate_passed is emitted from a stored gate event (gate_passed_events): when a gate of a site
--      first evaluates open (gate_eval) for a gate date, one event row is stored and one delivery is
--      queued per destination that chose the kind. Both switches stay off by default: the
--      integrations.gate_passed_enabled setting and outbound sending itself.
--   2. Default email kinds: mail.notification_kinds is seeded with the recommended kinds of
--      mail_kind_catalogue() only while it is still the untouched empty default (never admin-edited).
--      This activates nothing: mail sending and outbound sending stay off until an admin turns them
--      on, and a System Admin may change or clear the list in Settings at any time.
-- Mirror: apps/api/prisma/migrations/8108_outbound_catalog_complete/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; kinds text := 'record_rejected,gate_passed,record_cancelled,sla_not_started,sla_missing_attachment,sla_escalation,sla_near_max,sla_exceeded,sla_record_breach,sla_record_warning,sla_record_overdue,sla_task_warning,sla_task_overdue,due_date,expiry_radar,team_safety_cert,alert_rule,snag_raised,snag_closed,risk_raised,risk_changed'; k text; extra text := '';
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
        jsonb_build_object('kinds', 'record_rejected, record_cancelled, gate_passed', 'mail_kinds_default', 'recommended'),
        'Migration 8108: record_rejected, record_cancelled and gate_passed join the outbound catalog; default mail kinds seeded from the recommended list. Sending stays off until an admin turns it on.');

-- Stored gate events: the emit point for gate_passed. Gates are computed (gate_eval), so the first
-- time a gate evaluates open for a gate date is stored here exactly once (unique per site, gate and
-- gate date) and only then emitted. Nothing is stored or sent while either switch is off:
-- integrations.gate_passed_enabled (seeded off below) and outbound sending (outbound_enabled_now()).
CREATE TABLE IF NOT EXISTS public.gate_passed_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  gate_code text NOT NULL,
  gate_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, gate_code, gate_date)
);
REVOKE ALL ON public.gate_passed_events FROM PUBLIC;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('integrations.gate_passed_enabled', 'false'::jsonb,
        'Emit the gate_passed outbound event when a site gate first opens. Off by default; outbound sending must also be on.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.gate_passed_scan(p_site uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; g record; eid uuid; d record; pl jsonb; did uuid; emitted integer := 0;
BEGIN
  IF coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'integrations.gate_passed_enabled'), 'false') <> 'true' THEN
    RETURN 0;
  END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN 0; END IF;
  FOR r IN
    SELECT gr.link_code FROM public.phase_gate_rules gr
    JOIN public.sites s ON s.workflow_version_id = gr.workflow_id
    WHERE s.id = p_site AND gr.is_active
  LOOP
    SELECT * INTO g FROM public.gate_eval(p_site, r.link_code);
    IF g.status = 'open' AND g.gate_date IS NOT NULL THEN
      eid := NULL;
      INSERT INTO public.gate_passed_events (site_id, gate_code, gate_date)
      VALUES (p_site, r.link_code, g.gate_date)
      ON CONFLICT (site_id, gate_code, gate_date) DO NOTHING
      RETURNING id INTO eid;
      IF eid IS NOT NULL THEN
        emitted := emitted + 1;
        BEGIN
          pl := jsonb_build_object('event', 'gate_passed', 'site_id', p_site, 'gate_code', r.link_code,
                                   'gate_date', g.gate_date, 'gate_event_id', eid,
                                   'link', '/sites/' || p_site::text, 'at', clock_timestamp());
          FOR d IN SELECT * FROM public.outbound_destinations
                    WHERE active AND archived_at IS NULL AND 'gate_passed' = ANY (events)
                      AND cardinality(registers) = 0 LOOP
            did := NULL;
            INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
            VALUES (d.id, 'gate_passed', eid, pl) RETURNING id INTO did;
            IF d.kind = 'email' THEN
              PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL,
                left('gate_passed: ' || r.link_code, 200),
                'gate_passed: ' || r.link_code || E'\n' || (pl ->> 'link'),
                'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
              UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
            END IF;
          END LOOP;
        EXCEPTION WHEN OTHERS THEN
          NULL; -- a delivery failure never blocks the user's action; the stored event stays the record
        END;
      END IF;
    END IF;
  END LOOP;
  RETURN emitted;
END
$$;

-- Re-evaluate the gates of a site when the rows gate_eval reads change. The scan returns at once
-- while either switch is off, so this costs one settings read per change until an admin opts in.
CREATE OR REPLACE FUNCTION public.gate_passed_on_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.gate_passed_scan(NEW.site_id);
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS z_gate_passed_task ON public.task_instances;
CREATE TRIGGER z_gate_passed_task AFTER INSERT OR UPDATE ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.gate_passed_on_change();
-- 3991: permits live in register_records (key permits_hse); the gate trigger fires on those rows.
DROP TRIGGER IF EXISTS z_gate_passed_permit ON public.register_records;
CREATE TRIGGER z_gate_passed_permit AFTER INSERT OR UPDATE ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permits_hse')
  EXECUTE FUNCTION public.gate_passed_on_change();
DROP TRIGGER IF EXISTS z_gate_passed_change ON public.change_requests;
CREATE TRIGGER z_gate_passed_change AFTER INSERT OR UPDATE ON public.change_requests
  FOR EACH ROW EXECUTE FUNCTION public.gate_passed_on_change();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gate_passed_scan(uuid)', 'gate_passed_on_change()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT ON public.gate_passed_events TO pmis_definer;
  GRANT SELECT, DELETE ON public.gate_passed_events TO pmis_reset_owner;
END $$;

-- Data reset: gate_passed_events is derived emit state of the sites part, cleared with the project data
-- (the reset role clears it: SELECT, DELETE; both patches in place, idempotent).
DO $$
DECLARE def text; anchor text := '(''site_gate_state'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('gate_passed_events' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''gate_passed_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''change_requests'', ''site_gate_state'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''gate_passed_events''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' ''gate_passed_events'',');
  END IF;
END $$;
