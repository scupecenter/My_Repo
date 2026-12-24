-- 99963_event_coverage_registry: Event Coverage Registry.
-- The automation catalogue promised eleven engine sources (pmo, approval,
-- task, register, finance, integration, notification, report, document,
-- calendar, settings) but only pmo, register, settings and the legacy
-- notifications channel_failed actually emitted through the one intake
-- automation_emit_event into the transactional Outbox. This migration
-- closes that gap completely and proves it:
--   * automation_event_coverage_registry: one row per core unit naming its
--     source, its events, and its emitter (existing door or the coverage
--     trigger on its core table). Seeded here, mirrored in TypeScript
--     (src/jobs/event-coverage-registry.ts); the test asserts both agree.
--   * automation_event_coverage_emit(): the one trigger function for the
--     units that had no emitter. AFTER INSERT OR UPDATE on the unit core
--     table it emits through automation_emit_event in the SAME transaction,
--     so the Outbox row exists if and only if the core write commits.
--     Subject carries ids only, never record payload. Dedupe is the row id
--     plus a hash of the row, so a repeat of the same state is one event
--     and every real change is a new event. When orchestration is OFF, or
--     there is no signed actor/job, the trigger is a no-op and never breaks
--     the core write. An emit failure is recorded as a pending Outbox row
--     for the one drain (visible, retried, dead-lettered), never silent.
--     Notifications created by automation dispatch itself do not re-emit.
--   * automation_event_coverage_json(): System Admin read proving coverage
--     live: per unit the emitter, trigger presence, and Outbox counts.
-- Settings are the existing complete automation.orchestration switches
-- (master, event_intake, outbox, batch, attempts, retry minutes; all OFF
-- by default): activation only, no code after. No baseline is raised and
-- no gate is weakened. Mirror: db/sql/99963_event_coverage_registry.sql
-- (byte-identical).

CREATE TABLE IF NOT EXISTS public.automation_event_coverage_registry (
  unit text PRIMARY KEY CHECK (unit ~ '^[a-z][a-z0-9_]{1,60}$'),
  source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9_]{1,60}$'),
  events text[] NOT NULL CHECK (cardinality(events) >= 1),
  emitter_kind text NOT NULL CHECK (emitter_kind IN ('existing_door', 'coverage_trigger')),
  emitter_ref text NOT NULL CHECK (char_length(btrim(emitter_ref)) BETWEEN 1 AND 240),
  table_name text CHECK (table_name IS NULL OR table_name ~ '^[a-z][a-z0-9_]{1,60}$'),
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((emitter_kind = 'coverage_trigger') = (table_name IS NOT NULL))
);
ALTER TABLE public.automation_event_coverage_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_coverage_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS automation_event_coverage_registry_door ON public.automation_event_coverage_registry;
CREATE POLICY automation_event_coverage_registry_door ON public.automation_event_coverage_registry
  FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
REVOKE ALL ON public.automation_event_coverage_registry FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.automation_event_coverage_registry TO pmis_definer;

INSERT INTO public.automation_event_coverage_registry
  (unit, source, events, emitter_kind, emitter_ref, table_name, sort_order) VALUES
  ('pmo', 'pmo', ARRAY['gate_decided','project_changed','portfolio_changed','programme_changed','plc_stage_transitioned'], 'existing_door', 'pmo doors (9643/9690/9795/12085) + plc-event-contract', NULL, 10),
  ('approval', 'approval', ARRAY['approval_changed'], 'coverage_trigger', 'trigger on approval_decisions', 'approval_decisions', 20),
  ('task', 'task', ARRAY['task_changed'], 'coverage_trigger', 'trigger on task_instances', 'task_instances', 30),
  ('register', 'register', ARRAY['created','updated'], 'existing_door', 'register_records source-write trigger (12415)', NULL, 40),
  ('finance', 'finance', ARRAY['finance_changed'], 'coverage_trigger', 'trigger on pmo_ledger_entries', 'pmo_ledger_entries', 50),
  ('integration', 'integration', ARRAY['integration_changed'], 'coverage_trigger', 'trigger on integration_runs', 'integration_runs', 60),
  ('notification', 'notification', ARRAY['notification_created'], 'coverage_trigger', 'trigger on notifications; legacy channel_failed emits as notifications (4038)', 'notifications', 70),
  ('report', 'report', ARRAY['report_changed'], 'coverage_trigger', 'trigger on pmo_report_runs', 'pmo_report_runs', 80),
  ('document', 'document', ARRAY['document_changed'], 'coverage_trigger', 'trigger on document_engine_jobs', 'document_engine_jobs', 90),
  ('calendar', 'calendar', ARRAY['calendar_changed'], 'coverage_trigger', 'trigger on connect_meetings', 'connect_meetings', 100),
  ('settings', 'settings', ARRAY['settings_changed'], 'existing_door', 'settings engine door (4297/9640)', NULL, 110)
ON CONFLICT (unit) DO UPDATE SET source = EXCLUDED.source, events = EXCLUDED.events,
  emitter_kind = EXCLUDED.emitter_kind, emitter_ref = EXCLUDED.emitter_ref,
  table_name = EXCLUDED.table_name, sort_order = EXCLUDED.sort_order, updated_at = now();

CREATE OR REPLACE FUNCTION public.automation_event_coverage_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reg public.automation_event_coverage_registry;
  row_id text; dedupe text; subj jsonb;
BEGIN
  SELECT * INTO reg FROM public.automation_event_coverage_registry
   WHERE table_name = TG_TABLE_NAME AND emitter_kind = 'coverage_trigger' AND enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Notifications created by automation dispatch never re-emit (no loop).
  IF TG_TABLE_NAME = 'notifications'
     AND coalesce(current_setting('app.automation_emit', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  -- OFF is effective and never breaks the core write; a bare session with
  -- no signed actor/job queues nothing (the intake would refuse it).
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN NEW;
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RETURN NEW;
  END IF;
  row_id := to_jsonb(NEW) ->> 'id';
  IF row_id IS NULL THEN RETURN NEW; END IF;
  dedupe := 'coverage:' || reg.unit || ':' || row_id || ':' || md5(to_jsonb(NEW)::text);
  subj := jsonb_build_object(
    'record_id', row_id, 'unit', reg.unit, 'table', TG_TABLE_NAME,
    'op', lower(TG_OP), 'occurrence_key', dedupe,
    'label', reg.unit || ' ' || reg.events[1], 'link', '/admin/settings/automation');
  BEGIN
    PERFORM public.automation_emit_event(reg.source, reg.events[1], subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    -- Visible failure: queue the occurrence for the one Outbox drain with
    -- the error recorded; if even that fails, the core write rolls back
    -- rather than losing the event silently.
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES (reg.source, reg.events[1], subj,
            public.automation_event_subject_key(subj, dedupe), dedupe,
            'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  RETURN NEW;
END $$;
ALTER FUNCTION public.automation_event_coverage_emit() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.automation_event_coverage_emit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automation_event_coverage_emit() TO pmis_definer;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_decisions','task_instances','pmo_ledger_entries',
      'integration_runs','notifications','pmo_report_runs','document_engine_jobs','connect_meetings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS automation_event_coverage_emit ON public.%I', t);
    EXECUTE format('CREATE TRIGGER automation_event_coverage_emit AFTER INSERT OR UPDATE ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION public.automation_event_coverage_emit()', t);
  END LOOP;
END $$;

-- Live coverage proof (System Admin): every core unit, its emitter, whether
-- its trigger is installed, and its Outbox counts. Ids and counts only.
CREATE OR REPLACE FUNCTION public.automation_event_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin sees event coverage.'));
  END IF;
  RETURN jsonb_build_object(
    'intake', 'automation_emit_event',
    'outbox', 'automation_event_outbox',
    'enabled', public.automation_orchestration_enabled('event_intake'),
    'outbox_enabled', public.automation_orchestration_enabled('outbox'),
    'units', coalesce((SELECT jsonb_agg(u ORDER BY u.sort_order) FROM (
      SELECT r.unit, r.source, r.events, r.emitter_kind, r.emitter_ref, r.table_name, r.enabled, r.sort_order,
        CASE WHEN r.emitter_kind = 'coverage_trigger' THEN EXISTS (
          SELECT 1 FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relname = r.table_name AND tr.tgname = 'automation_event_coverage_emit'
             AND NOT tr.tgisinternal)
        ELSE true END AS emitter_present,
        (SELECT count(*) FROM public.automation_event_outbox o
          WHERE o.source = r.source OR (r.unit = 'notification' AND o.source = 'notifications')) AS outbox_total,
        (SELECT count(*) FROM public.automation_event_outbox o
          WHERE (o.source = r.source OR (r.unit = 'notification' AND o.source = 'notifications'))
            AND o.status = 'pending') AS outbox_pending,
        (SELECT count(*) FROM public.automation_event_outbox o
          WHERE (o.source = r.source OR (r.unit = 'notification' AND o.source = 'notifications'))
            AND o.status = 'dead') AS outbox_dead,
        (SELECT max(o.created_at) FROM public.automation_event_outbox o
          WHERE o.source = r.source OR (r.unit = 'notification' AND o.source = 'notifications')) AS last_event_at
      FROM public.automation_event_coverage_registry r) u), '[]'::jsonb));
END $$;
ALTER FUNCTION public.automation_event_coverage_json() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.automation_event_coverage_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automation_event_coverage_json() TO pmis_definer, pmis_app;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.automation_event_coverage_json() TO sham_app';
  END IF;
END $$;
