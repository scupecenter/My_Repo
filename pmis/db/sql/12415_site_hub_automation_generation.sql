-- 12415_site_hub_automation_generation (Master decision 450, item 9662, slice 3; carrier #1156):
-- Site Hub automation generation guard on the existing engines only.
-- Mirror: db/sql/12415_site_hub_automation_generation.sql (kept byte-identical to
-- prisma/migrations/12415_site_hub_automation_generation/migration.sql).
--
-- WHAT THIS ADDS. No new engine, queue, dedupe store, run log, table or permission key:
--   1. site_hub_generation_blockers(plan): the live blocker list for generation, read from the
--      existing owners -- the automation orchestration switch and the record_event flows
--      (automation-flows), PLC gate decisions (pmo-path, pmo_stage_gate_decisions), WBS packages
--      (pmo-wbs, pmo_wbs_nodes), launch waves (launch_waves / launch_wave_sites) and the rollout
--      plan lines that join a site/wave to the plan, in the same fixed order as the pure rules
--      (site-hub-automation.rules.ts): automation_disabled, flow_disabled,
--      project_not_activated, site_not_joined_to_plan, gate_not_passed,
--      package_closed_or_cancelled, site_moved_without_approval. No generation while the
--      automation or its flow is disabled, before project activation + site/wave joined to the
--      plan + plan gate 'go'; no generation into a closed (done) or cancelled
--      package/site/wave; no generation for a site moved out of the plan's project without
--      approval (a wave joined to the plan is the approved joining).
--   2. A BEFORE INSERT OR UPDATE OR DELETE guard on rollout_plans plus a line guard on
--      rollout_plan_lines: neither the one generation door (rollout_plan_apply) nor a direct
--      INSERT of an already-'applied' plan can reach status 'applied' while a blocker stands,
--      and re-pointing an applied plan at another project/code/version is judged again the
--      same way. The guard first share-locks the orchestration settings row and the enabled
--      record_event flows, so a concurrent disable either lands first (and blocks) or waits
--      for the generation transaction -- it can never slip in between check and commit.
--      Raising there rolls the whole apply/insert transaction back, so nothing is generated
--      partially; fixing the blocker and retrying the same approved plan generates once
--      (apply stays idempotent). Once applied, the plan is the generation record: it cannot
--      be un-applied (only superseded by a newer applied version), a superseded plan cannot
--      change status again, its lines are frozen against INSERT/UPDATE/DELETE, and neither
--      plan nor lines can be deleted outside a running data reset (data_reset_deleting()).
--   3. A source-write trigger on register_records: one saved source write emits exactly one
--      register created/updated event through the one automation_emit_event intake, with the
--      deterministic dedupe key register:{entity_id}:v{version_no}:{version} -- the event type
--      is deliberately not part of the key, so the same saved write can never fire once as
--      'created' and again as 'updated', and the identity the key is built from
--      (entity_id/register_key/version_no, and a version counter that never goes backwards)
--      is immutable, so no update can forge a second key for the same saved write. A repeat
--      emit duplicates nothing, a disabled automation prevents firing, and a consumer failure
--      stays in the existing fire log/outbox (automation_flow_fires /
--      automation_event_outbox) for a retry that delivers once -- including when the outbox
--      switch is off and the intake dispatched synchronously: the returned consumer errors
--      are recorded as a pending outbox row under the same dedupe key instead of being
--      dropped. If the emit itself fails before an outbox row exists, the failure is recorded
--      the same way; if even that record cannot be written, the error is re-raised and the
--      source write rolls back with it -- an event is never silently lost. The write itself
--      never fails because of a consumer.
--   4. automation_settings_changed_trg is narrowed: a ui.features change confined to the Site
--      Hub sub-menu names/scopes/default_scopes (rename/reorder of the list) emits no event.
--      Opening the list is a read and already emits nothing. Every other settings change keeps
--      emitting exactly as before, and its emit failure is no longer swallowed into a warning:
--      it is recorded as a pending outbox row under the settings occurrence key for one
--      retry, or re-raised (rolling the save back) when even that record cannot be written.
SELECT set_config('app.region_ids', '*', true);

-- LATE BINDING. Migrations apply in lexicographic name order, so 12415
-- replays before 9643 creates projects, before 9799 creates
-- rollout_plans/rollout_plan_lines and before register_records and
-- the automation tables exist. Function bodies that read those
-- tables are therefore created without body validation (the 12083
-- pattern; the full test suite exercises every body after all
-- migrations are applied), trigger attachment and the definer
-- grant below are guarded on the tables existing, and
-- 9995_site_hub_automation_late_binding installs exactly those
-- bindings once the tables exist, re-applying the narrowed
-- automation_settings_changed_trg that 4297 would otherwise
-- overwrite on a fresh install.
SET check_function_bodies = off;

-- The blocker computation over a plan identity + project, so the guard
-- can judge a plan row that is being INSERTed already 'applied' (its
-- lines cannot exist yet, so no line blocker can stand) exactly as it
-- judges an UPDATE to 'applied'. The public wrapper below keeps the
-- one-argument door the API and tests use.
CREATE OR REPLACE FUNCTION public.site_hub_generation_blockers_row(p_plan uuid, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  -- record, not public.projects%ROWTYPE: the projects table is created after this
  -- migration in lexicographic replay, and %ROWTYPE resolves at creation time.
  proj record;
  blockers text[] := '{}';
  line_blockers text[] := '{}';
  l record;
  joined boolean;
BEGIN
  -- Disabled automation/flow first, in the pure-rules order: generation
  -- is automation work, so while the orchestration event intake is off
  -- (the same predicate the source trigger and the intake use) or no
  -- enabled record_event flow exists to consume source writes, nothing
  -- generates and no door may report allowed.
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    blockers := array_append(blockers, 'automation_disabled');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.automation_flows f
     WHERE f.enabled AND f.trigger ->> 'kind' = 'record_event'
  ) THEN
    blockers := array_append(blockers, 'flow_disabled');
  END IF;
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  -- Activation: a draft/on-hold/terminated/complete or inactive
  -- project generates nothing.
  IF proj.id IS NULL OR proj.status <> 'active' OR NOT coalesce(proj.is_active, false) THEN
    blockers := array_append(blockers, 'project_not_activated');
  END IF;
  -- Every line that would generate must name a site joined to this plan:
  -- the site belongs to the plan's project, or a live launch wave joined
  -- to the plan carries it. Completed-and-skipped work is not generation.
  -- Line blockers are collected apart and merged below in pure order.
  FOR l IN
    SELECT rl.site_id, rl.site_code, rl.wbs_code, rl.activity_code,
           s.project_id AS site_project_id, s.overall_status::text AS site_status
      FROM public.rollout_plan_lines rl
      LEFT JOIN public.sites s ON s.id = rl.site_id
     WHERE rl.plan_id = p_plan
       AND coalesce(rl.diff_action, 'create') NOT IN ('error', 'conflict', 'skip_done')
     ORDER BY rl.line_no
  LOOP
    IF l.site_id IS NULL THEN
      IF NOT ('site_not_joined_to_plan' = ANY (line_blockers)) THEN
        line_blockers := array_append(line_blockers, 'site_not_joined_to_plan');
      END IF;
      CONTINUE;
    END IF;
    joined := l.site_project_id IS NOT DISTINCT FROM p_project
      OR EXISTS (
        SELECT 1 FROM public.launch_wave_sites ws
          JOIN public.launch_waves w
            ON w.code = ws.wave_code AND w.removed_at IS NULL
         WHERE ws.removed_at IS NULL
           AND ws.site_ref IN (l.site_code, l.site_id::text)
           AND w.project_ref IN (p_project::text, proj.code)
           AND w.status NOT IN ('cancelled', 'completed')
           AND ws.status <> 'dropped'
      );
    IF NOT joined THEN
      -- The site was joined at preview and has since moved out (or was
      -- never approved into this plan): generation is refused until the
      -- move is approved by re-joining it to the plan/project or wave.
      IF NOT ('site_moved_without_approval' = ANY (line_blockers)) THEN
        line_blockers := array_append(line_blockers, 'site_moved_without_approval');
      END IF;
    END IF;
    IF l.site_status = 'cancelled'
       OR EXISTS (
         SELECT 1 FROM public.pmo_wbs_nodes wn
          WHERE wn.site_id = l.site_id
            AND wn.code = coalesce(l.wbs_code, l.activity_code)
            AND (wn.removed_at IS NOT NULL OR wn.status = 'done')
       )
       OR EXISTS (
         SELECT 1 FROM public.launch_wave_sites ws
           JOIN public.launch_waves w
             ON w.code = ws.wave_code AND w.removed_at IS NULL
          WHERE ws.removed_at IS NULL
            AND ws.site_ref IN (l.site_code, l.site_id::text)
            AND w.project_ref IN (p_project::text, proj.code)
            AND (w.status = 'cancelled' OR ws.status = 'dropped')
       ) THEN
      IF NOT ('package_closed_or_cancelled' = ANY (line_blockers)) THEN
        line_blockers := array_append(line_blockers, 'package_closed_or_cancelled');
      END IF;
    END IF;
  END LOOP;
  IF 'site_not_joined_to_plan' = ANY (line_blockers) THEN
    blockers := array_append(blockers, 'site_not_joined_to_plan');
  END IF;
  -- The PLC plan gate: the latest decision for this project must be 'go'.
  IF NOT EXISTS (
    SELECT 1 FROM (
      SELECT d.decision FROM public.pmo_stage_gate_decisions d
       WHERE d.gate_key = 'plan' AND d.subject_kind = 'project'
         AND d.subject_id = p_project
       ORDER BY d.decided_at DESC, d.round DESC LIMIT 1
    ) latest WHERE latest.decision = 'go'
  ) THEN
    blockers := array_append(blockers, 'gate_not_passed');
  END IF;
  IF 'package_closed_or_cancelled' = ANY (line_blockers) THEN
    blockers := array_append(blockers, 'package_closed_or_cancelled');
  END IF;
  IF 'site_moved_without_approval' = ANY (line_blockers) THEN
    blockers := array_append(blockers, 'site_moved_without_approval');
  END IF;
  RETURN jsonb_build_object('plan_id', p_plan,
    'allowed', cardinality(blockers) = 0,
    'blockers', to_jsonb(blockers));
END $$;

CREATE OR REPLACE FUNCTION public.site_hub_generation_blockers(p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.rollout_plans%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('plan_id', p_plan, 'allowed', false,
      'blockers', jsonb_build_array('plan_not_found'));
  END IF;
  RETURN public.site_hub_generation_blockers_row(p.id, p.project_id);
END $$;

-- The generation guard: rollout_plan_apply generates, then flips the plan
-- to 'applied' in the same transaction; a direct INSERT already 'applied'
-- is the same claim without the door. Refusing either rolls the
-- generation/insert back with it -- no partial generation, and the
-- approved plan can be retried once the blocker clears. A plan already
-- 'applied' being updated in place is not re-judged, but re-pointing it
-- at another project/code/version is a new generation claim and is.
-- Once applied the plan is the generation record: it leaves 'applied'
-- only to 'superseded' (the one transition rollout_plan_apply makes),
-- a superseded plan never changes status again, and neither is deleted
-- outside a running data reset.
CREATE OR REPLACE FUNCTION public.site_hub_generation_guard_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('applied', 'superseded')
       AND NOT public.data_reset_deleting() THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'Site Hub generation is blocked: an applied or superseded rollout plan is the generation record and is never deleted outside a data reset.'));
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'superseded'
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub generation is blocked: a superseded rollout plan is terminal and cannot change status again.'));
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'applied'
     AND NEW.status IS DISTINCT FROM 'applied'
     AND NEW.status IS DISTINCT FROM 'superseded' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub generation is blocked: an applied rollout plan cannot be un-applied; a newer applied version supersedes it.'));
  END IF;
  IF NEW.status IS DISTINCT FROM 'applied' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'applied'
     AND OLD.project_id IS NOT DISTINCT FROM NEW.project_id
     AND OLD.code IS NOT DISTINCT FROM NEW.code
     AND OLD.version_no IS NOT DISTINCT FROM NEW.version_no THEN
    RETURN NEW;
  END IF;
  -- Serialize against a concurrent disable: share-locking the
  -- orchestration settings row and the enabled record_event flows makes
  -- a disable transaction either commit first (and the blockers below
  -- then refuse) or wait until this generation transaction ends. The
  -- disable can never land between the blocker check and the commit.
  PERFORM 1 FROM public.settings
   WHERE key = 'automation.orchestration' FOR SHARE;
  PERFORM 1 FROM public.automation_flows
   WHERE enabled AND trigger ->> 'kind' = 'record_event' FOR SHARE;
  b := public.site_hub_generation_blockers_row(NEW.id, NEW.project_id);
  IF NOT coalesce((b ->> 'allowed')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub generation is blocked: the automation and its flow must be enabled, activation, site/wave joined to the plan and the plan gate must all stand, with no closed/cancelled package and no site moved without approval.',
      'blockers', b -> 'blockers'));
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.rollout_plans') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_generation_guard ON public.rollout_plans';
    EXECUTE 'CREATE TRIGGER site_hub_generation_guard
      BEFORE INSERT OR UPDATE OR DELETE ON public.rollout_plans
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_generation_guard_trg()';
  END IF;
END $$;

-- The lines of an applied/superseded plan are the frozen generation set:
-- inserting a blocked line after the guard judged the plan, rewriting a
-- line, moving a line between plans or deleting one would all falsify
-- what was generated, so INSERT/UPDATE/DELETE refuse while either the
-- old or the new parent plan is applied/superseded. Preview/import/apply
-- write lines only while the plan is draft/previewed/approved, and a
-- running data reset deletes lines under its marker.
CREATE OR REPLACE FUNCTION public.site_hub_generation_line_guard_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[] := '{}';
BEGIN
  IF public.data_reset_deleting() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'DELETE' THEN ids := ids || NEW.plan_id; END IF;
  IF TG_OP <> 'INSERT' THEN ids := ids || OLD.plan_id; END IF;
  IF EXISTS (
    SELECT 1 FROM public.rollout_plans p
     WHERE p.id = ANY (ids) AND p.status IN ('applied', 'superseded')
  ) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub generation is blocked: the lines of an applied or superseded rollout plan are frozen; generation changes go through a new plan version.'));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.rollout_plan_lines') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_generation_line_guard ON public.rollout_plan_lines';
    EXECUTE 'CREATE TRIGGER site_hub_generation_line_guard
      BEFORE INSERT OR UPDATE OR DELETE ON public.rollout_plan_lines
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_generation_line_guard_trg()';
  END IF;
END $$;

-- The dedupe key of a source write is built from the record identity
-- (entity_id + version_no + version, under its register_key). That
-- identity is immutable and the write counter never goes backwards, so
-- no update can forge a second occurrence key for the same saved write
-- and fire it again; a new business version is a new register_records
-- row, exactly as the register engine already creates it.
CREATE OR REPLACE FUNCTION public.site_hub_source_identity_guard_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.entity_id IS DISTINCT FROM NEW.entity_id
     OR OLD.register_key IS DISTINCT FROM NEW.register_key
     OR OLD.version_no IS DISTINCT FROM NEW.version_no
     OR NEW.version < OLD.version THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub source identity is immutable: entity_id, register_key and version_no never change and the version counter never goes backwards, so one saved write keeps one dedupe key.'));
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.register_records') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_source_identity_guard ON public.register_records';
    EXECUTE 'CREATE TRIGGER site_hub_source_identity_guard
      BEFORE UPDATE OF entity_id, register_key, version_no, version
      ON public.register_records
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_source_identity_guard_trg()';
  END IF;
END $$;

-- Record an emit/consumer failure in the existing outbox under the same
-- dedupe key, so the one drain retry delivers it exactly once; a row
-- the intake did manage to write wins (ON CONFLICT DO NOTHING). If even
-- the record cannot be written this raises, and the caller's write rolls
-- back with it -- a failure is never silently swallowed.
CREATE OR REPLACE FUNCTION public.site_hub_record_emit_failure(
  p_source text, p_event text, p_subject jsonb, p_key text, p_error text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.automation_event_outbox
    (source, event, subject, dedupe_key, status, attempts, last_error, available_at)
  VALUES (p_source, p_event, p_subject, p_key, 'pending', 0,
          left(p_error, 500), now())
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'site hub % event % could not be emitted or recorded (%): %',
    p_source, p_key, SQLERRM, p_error;
END $$;

-- One event per saved source write, through the one intake. The dedupe
-- key is deterministic per saved write, so a retry/replay duplicates
-- nothing; while the automation is disabled this writes nothing at all.
CREATE OR REPLACE FUNCTION public.site_hub_source_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; key text; proj uuid; subj jsonb; emit_err text; res jsonb;
BEGIN
  -- No blanket exception swallow: a guard/read failure here fails the
  -- write atomically rather than silently losing its event. Only the
  -- emit call below is caught, and only to record it for one retry.
    IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN
      RETURN NULL;
    END IF;
    IF public.app_actor() IS NULL
       AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
      RETURN NULL;
    END IF;
    IF NOT public.automation_orchestration_enabled('event_intake') THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.data IS NOT DISTINCT FROM NEW.data
       AND OLD.custom IS NOT DISTINCT FROM NEW.custom THEN
      RETURN NULL;
    END IF;
    ev := CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END;
    -- One saved write, one key: the event type is not part of the key,
    -- so this write can never fire again under the other type, here or
    -- through the explicit API door (same key built in the pure rules).
    key := 'register:' || NEW.entity_id::text || ':v' || NEW.version_no
           || ':' || NEW.version;
    SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = NEW.site_id;
    subj := jsonb_build_object(
        'record_id', NEW.id, 'entity_id', NEW.entity_id,
        'register_key', NEW.register_key, 'version_no', NEW.version_no,
        'version', NEW.version, 'site_id', NEW.site_id,
        'project_id', proj, 'region_id', NEW.region_id,
        'actor_id', public.app_actor(), 'occurrence_key', key,
        'event', ev,
        'label', 'Site Hub source ' || NEW.register_key || ' ' || ev,
        'link', '/sites?layout=hub');
    BEGIN
      res := public.automation_emit_event('register', ev, subj, key);
    EXCEPTION WHEN OTHERS THEN
      -- The emit failed, possibly before any outbox row existed. Record
      -- the failure in the existing outbox under the same dedupe key so
      -- the one drain retry delivers it exactly once. If even the
      -- record cannot be written, the helper re-raises: the source write
      -- rolls back with the error instead of silently losing its event.
      emit_err := SQLERRM;
      PERFORM public.site_hub_record_emit_failure('register', ev, subj, key, emit_err);
      RAISE WARNING 'site hub source event % recorded for retry: %', NEW.id, emit_err;
      RETURN NULL;
    END;
    -- Consumer failure with the outbox switch off: the intake dispatched
    -- synchronously, released the failed flow's claim and returned the
    -- errors with no outbox row behind them. Record them as a pending
    -- row under the same key so the failure stands in the run log and
    -- the one drain retry (once the outbox is on) delivers exactly
    -- once; flows that already fired keep their claims and do not
    -- re-fire. With the outbox on, the intake's own row already carries
    -- the failure and this result has no top-level errors.
    IF jsonb_typeof(res -> 'errors') = 'array'
       AND jsonb_array_length(res -> 'errors') > 0 THEN
      PERFORM public.site_hub_record_emit_failure(
        'register', ev, subj, key, (res -> 'errors')::text);
      RAISE WARNING 'site hub source event % consumer failure recorded for retry: %',
        NEW.id, res -> 'errors';
    END IF;
  RETURN NULL;
END $$;
DO $$
BEGIN
  IF to_regclass('public.register_records') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS zz_site_hub_source_event ON public.register_records';
    EXECUTE 'CREATE TRIGGER zz_site_hub_source_event
      AFTER INSERT OR UPDATE OF data, custom ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.site_hub_source_event_trg()';
  END IF;
END $$;

-- Rename/reorder of the Site Hub sub-menu list is presentation only: a
-- ui.features change confined to sections.site_hub names/scopes/
-- default_scopes emits no settings_changed event. Any other change keeps
-- emitting exactly as before (migration 4297), except that an emit or
-- consumer failure is never swallowed into a warning alone: it is
-- recorded as a pending outbox row under the settings occurrence key
-- for the one drain retry, and if even that record cannot be written
-- the error is re-raised and the settings save rolls back with it.
CREATE OR REPLACE FUNCTION public.automation_settings_changed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE occ text; subj jsonb; changed text[]; res jsonb; emit_err text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.value IS NOT DISTINCT FROM NEW.value THEN RETURN NULL; END IF;
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN NULL; END IF;
  IF NEW.key = 'ui.features' AND TG_OP = 'UPDATE' AND OLD.value IS NOT NULL
     AND (OLD.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}')
         IS NOT DISTINCT FROM
         (NEW.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}') THEN
    RETURN NULL;
  END IF;
  occ := 'settings:' || NEW.key || ':'
    || coalesce(extract(epoch FROM NEW.updated_at)::bigint::text, '0')
    || ':' || md5(coalesce(NEW.value::text, ''));
  -- The same subject the emit door builds (changed field names, never
  -- values), so a recorded retry dispatches exactly like the original.
  IF TG_OP = 'UPDATE'
     AND jsonb_typeof(OLD.value) = 'object' AND jsonb_typeof(NEW.value) = 'object' THEN
    SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO changed FROM (
      SELECT k FROM jsonb_object_keys(OLD.value) k WHERE (OLD.value -> k) IS DISTINCT FROM (NEW.value -> k)
      UNION
      SELECT k FROM jsonb_object_keys(NEW.value) k WHERE (OLD.value -> k) IS DISTINCT FROM (NEW.value -> k)) u;
  ELSE
    changed := ARRAY['value'];
  END IF;
  subj := jsonb_build_object('setting_key', NEW.key,
    'changed_fields', to_jsonb(changed), 'actor_id', public.app_actor(),
    'target', NEW.key, 'occurrence_key', occ,
    'label_en', 'Setting changed: ' || NEW.key,
    'label_ar', 'تغيّر إعداد: ' || NEW.key, 'link', '/settings');
  BEGIN
    res := public.automation_settings_changed_emit(NEW.key,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.value END, NEW.value, occ);
  EXCEPTION WHEN OTHERS THEN
    -- The orchestration key itself never emits (the door returns
    -- 'skipped' for it before anything can fail), so a failure there is
    -- not recordable as an event: re-raise it rather than swallow it,
    -- and the admin's disable switch is never silently lost either.
    IF NEW.key = 'automation.orchestration' THEN RAISE; END IF;
    emit_err := SQLERRM;
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, emit_err);
    RAISE WARNING 'automation settings_changed emit % recorded for retry: %',
      NEW.key, emit_err;
    RETURN NULL;
  END;
  IF jsonb_typeof(res -> 'errors') = 'array'
     AND jsonb_array_length(res -> 'errors') > 0 THEN
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, (res -> 'errors')::text);
    RAISE WARNING 'automation settings_changed emit % consumer failure recorded for retry: %',
      NEW.key, res -> 'errors';
  END IF;
  RETURN NULL;
END $$;

DO $$
BEGIN
  IF to_regclass('public.rollout_plans') IS NOT NULL
     AND to_regclass('public.rollout_plan_lines') IS NOT NULL
     AND to_regclass('public.launch_waves') IS NOT NULL
     AND to_regclass('public.launch_wave_sites') IS NOT NULL
     AND to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL
     AND to_regclass('public.automation_flows') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.rollout_plans, public.rollout_plan_lines,
      public.launch_waves, public.launch_wave_sites,
      public.pmo_stage_gate_decisions, public.automation_flows TO pmis_definer';
  END IF;
END $$;
DO $$
BEGIN
  ALTER FUNCTION public.site_hub_generation_blockers(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_generation_blockers_row(uuid, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_generation_guard_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_generation_line_guard_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_source_identity_guard_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_source_event_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_record_emit_failure(text, text, jsonb, text, text)
    OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.site_hub_generation_blockers(uuid),
    public.site_hub_generation_blockers_row(uuid, uuid),
    public.site_hub_generation_guard_trg(),
    public.site_hub_generation_line_guard_trg(),
    public.site_hub_source_identity_guard_trg(),
    public.site_hub_source_event_trg(),
    public.site_hub_record_emit_failure(text, text, jsonb, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.site_hub_generation_blockers(uuid)
    TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.site_hub_generation_blockers(uuid)
      TO pmis_app;
  END IF;
END $$;

SET check_function_bodies = on;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_hub_automation_generation_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12415, 'item', '9662', 'slice', 3,
          'doors', jsonb_build_array('site_hub_generation_blockers',
            'site_hub_generation_guard', 'site_hub_generation_line_guard',
            'site_hub_source_identity_guard', 'zz_site_hub_source_event')),
        'Site Hub automation generation guard (migration 12415): existing engines only, no generation while automation/flow disabled or before activation + site/wave joined to plan + gate (plan INSERT/UPDATE/DELETE and line INSERT/UPDATE/DELETE guarded, applied record frozen, concurrent disable serialized), one deduped source event under an event-type-free key built from an immutable identity, emit and consumer failures recorded in the outbox for one retry and never swallowed, list rename/reorder emits nothing.');
