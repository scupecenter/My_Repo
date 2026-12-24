-- 99965_event_coverage_registry: Event Coverage Registry.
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
-- The registry table is configuration (seeded coverage contract, like
-- automation_flows), so a project data reset KEEPS it: data_reset_plan()
-- is patched in place below (0361 pattern, anchor automation_silent_alerts
-- from 99962, which replays before this migration; renumbered from
-- 99963 to 99965 on 2026-12-24 because 99963 is automation_tower_read_door
-- (#4395) and 99964 is authority_matrix_registry_guard (#4401) on main) and
-- docs/ops/data-reset.md carries the same decision row.
-- car_dispatcher and financial_advances are register_records registers, so
-- the register unit emits for them with register_key in the subject;
-- daily_plan has its own daily_plans/daily_plan_rows tables (not a
-- register) and every row/lock change touches the header, hence its unit.
-- Settings are the existing complete automation.orchestration switches
-- (master, event_intake, outbox, batch, attempts, retry minutes; all OFF
-- by default): activation only, no code after. No baseline is raised and
-- no gate is weakened. Mirror: db/sql/99965_event_coverage_registry.sql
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
  ('settings', 'settings', ARRAY['settings_changed'], 'existing_door', 'settings engine door (4297/9640)', NULL, 110),
  ('daily_plan', 'daily_plan', ARRAY['daily_plan_changed'], 'coverage_trigger', 'trigger on daily_plans', 'daily_plans', 120)
ON CONFLICT (unit) DO UPDATE SET source = EXCLUDED.source, events = EXCLUDED.events,
  emitter_kind = EXCLUDED.emitter_kind, emitter_ref = EXCLUDED.emitter_ref,
  table_name = EXCLUDED.table_name, sort_order = EXCLUDED.sort_order, updated_at = now();

CREATE OR REPLACE FUNCTION public.automation_event_coverage_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reg public.automation_event_coverage_registry;
  row_id text; dedupe text; subj jsonb;
  prior_emit text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  SELECT * INTO reg FROM public.automation_event_coverage_registry
   WHERE table_name = TG_TABLE_NAME AND emitter_kind = 'coverage_trigger' AND enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Notifications created by automation dispatch never re-emit (no loop).
  -- app.automation_emit is '1' only while an emit/dispatch is actually on
  -- the stack: this trigger restores the prior value after its own emit
  -- below, because automation_emit_event sets it transaction-locally and
  -- never clears it, which otherwise leaks into every later core write in
  -- the same transaction and silently suppresses its coverage event.
  IF TG_TABLE_NAME = 'notifications' AND prior_emit = '1' THEN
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
  IF prior_emit = '1' THEN
    -- Nested core write caused by dispatch itself: queue the occurrence as
    -- a pending Outbox row for the one drain, never emit (and drain)
    -- recursively inside dispatch. Visible, ordered, deduped as usual.
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
    VALUES (reg.source, reg.events[1], subj,
            public.automation_event_subject_key(subj, dedupe), dedupe,
            'pending', 0, now())
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN NEW;
  END IF;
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
  -- Restore the flag automation_emit_event set transaction-locally, so a
  -- later core write in this same transaction still emits its own event.
  PERFORM set_config('app.automation_emit', prior_emit, true);
  RETURN NEW;
END $$;
ALTER FUNCTION public.automation_event_coverage_emit() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.automation_event_coverage_emit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automation_event_coverage_emit() TO pmis_definer;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_decisions','task_instances','pmo_ledger_entries',
      'integration_runs','notifications','pmo_report_runs','document_engine_jobs','connect_meetings','daily_plans'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS automation_event_coverage_emit ON public.%I', t);
    EXECUTE format('CREATE TRIGGER automation_event_coverage_emit AFTER INSERT OR UPDATE ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION public.automation_event_coverage_emit()', t);
  END LOOP;
END $$;

-- Data reset coverage: the registry is configuration (the seeded coverage
-- contract, like automation_flows), so a reset KEEPS it. data_reset_plan()
-- is patched in place (0361 pattern), never redefined; the anchor is
-- automation_silent_alerts (99962, replayed before 99965).
-- docs/ops/data-reset.md carries the same decision row.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_event_coverage_registry''' IN def) = 0 THEN
    IF position('''automation_silent_alerts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_silent_alerts anchor was not found'; END IF;
    def := replace(def, '''automation_silent_alerts''', '''automation_silent_alerts'', ''automation_event_coverage_registry''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.automation_event_coverage_registry TO pmis_reset_owner;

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

-- Intake audit/defaults hygiene (same occurrence, one audit; event audits are
-- not value audits): automation_settings_changed writes an audit row on
-- entity_type 'setting' during the settings INSERT, before the value audit,
-- so settings_defaults_json() must not take it as the shipped-value basis;
-- and a redelivered occurrence dispatched again (outbox toggled between
-- deliveries) must not write a second automation_event_emit audit row.
-- Both functions are patched in place (0361 pattern); anchors are exact and
-- a missing anchor fails the migration loudly instead of silently skipping.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.settings_defaults_json()'::regprocedure);
  IF position('automation_settings_changed' IN def) = 0 THEN
    IF position('a.entity_type = ''setting'' AND a.entity_id = e.key' IN def) = 0 THEN
      RAISE EXCEPTION 'settings_defaults_json: setting audit anchor was not found';
    END IF;
    def := replace(def, 'a.entity_type = ''setting'' AND a.entity_id = e.key',
      'a.entity_type = ''setting'' AND a.entity_id = e.key AND a.action <> ''automation_settings_changed''');
    def := replace(def, 'SELECT entity_id FROM public.audit_log WHERE entity_type = ''setting''',
      'SELECT entity_id FROM public.audit_log WHERE entity_type = ''setting'' AND action <> ''automation_settings_changed''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.automation_emit_dispatch(text,text,jsonb,text)'::regprocedure);
  IF position('''occurrence'', v_period_key' IN def) = 0 THEN
    IF position('jsonb_build_object(''source'', p_source, ''event'', p_event, ''target'', v_target, ''flows'', flows_n' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: emit audit anchor was not found';
    END IF;
    def := replace(def,
      'IF flows_n > 0 THEN' || chr(10) || '    PERFORM public.log_audit_write(''automation_event_emit''',
      'IF flows_n > 0 AND NOT EXISTS (SELECT 1 FROM public.audit_log al WHERE al.action = ''automation_event_emit'' AND al.after ->> ''occurrence'' = v_period_key AND al.after ->> ''target'' = v_target) THEN' || chr(10) || '    PERFORM public.log_audit_write(''automation_event_emit''');
    def := replace(def,
      'jsonb_build_object(''source'', p_source, ''event'', p_event, ''target'', v_target, ''flows'', flows_n',
      'jsonb_build_object(''source'', p_source, ''event'', p_event, ''target'', v_target, ''occurrence'', v_period_key, ''flows'', flows_n');
    IF position('NOT EXISTS (SELECT 1 FROM public.audit_log al' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: emit audit guard anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;
