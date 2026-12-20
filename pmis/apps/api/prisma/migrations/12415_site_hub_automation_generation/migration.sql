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
--   2. A BEFORE INSERT OR UPDATE guard on rollout_plans: neither the one generation door
--      (rollout_plan_apply) nor a direct INSERT of an already-'applied' plan can reach status
--      'applied' while a blocker stands. Raising there rolls the whole apply/insert
--      transaction back, so nothing is generated partially; fixing the blocker and retrying
--      the same approved plan generates once (apply stays idempotent).
--   3. A source-write trigger on register_records: one saved source write emits exactly one
--      register created/updated event through the one automation_emit_event intake, with the
--      deterministic dedupe key register:{entity_id}:v{version_no}:{version} -- the event type
--      is deliberately not part of the key, so the same saved write can never fire once as
--      'created' and again as 'updated'. A repeat emit duplicates nothing, a disabled
--      automation prevents firing, and a consumer failure stays in the existing fire
--      log/outbox (automation_flow_fires / automation_event_outbox) for a retry that delivers
--      once. If the emit itself fails before an outbox row exists, the failure is recorded as
--      a pending outbox row under the same dedupe key for that one retry; if even that record
--      cannot be written, the error is re-raised and the source write rolls back with it --
--      an event is never silently lost. The write itself never fails because of a consumer.
--   4. automation_settings_changed_trg is narrowed: a ui.features change confined to the Site
--      Hub sub-menu names/scopes/default_scopes (rename/reorder of the list) emits no event.
--      Opening the list is a read and already emits nothing. Every other settings change keeps
--      emitting exactly as before.
SELECT set_config('app.region_ids', '*', true);

-- The blocker computation over a plan identity + project, so the guard
-- can judge a plan row that is being INSERTed already 'applied' (its
-- lines cannot exist yet, so no line blocker can stand) exactly as it
-- judges an UPDATE to 'applied'. The public wrapper below keeps the
-- one-argument door the API and tests use.
CREATE OR REPLACE FUNCTION public.site_hub_generation_blockers_row(p_plan uuid, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  proj public.projects%ROWTYPE;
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
    blockers := blockers || 'automation_disabled';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.automation_flows f
     WHERE f.enabled AND f.trigger ->> 'kind' = 'record_event'
  ) THEN
    blockers := blockers || 'flow_disabled';
  END IF;
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  -- Activation: a draft/on-hold/terminated/complete or inactive
  -- project generates nothing.
  IF proj.id IS NULL OR proj.status <> 'active' OR NOT coalesce(proj.is_active, false) THEN
    blockers := blockers || 'project_not_activated';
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
        line_blockers := line_blockers || 'site_not_joined_to_plan';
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
        line_blockers := line_blockers || 'site_moved_without_approval';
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
        line_blockers := line_blockers || 'package_closed_or_cancelled';
      END IF;
    END IF;
  END LOOP;
  IF 'site_not_joined_to_plan' = ANY (line_blockers) THEN
    blockers := blockers || 'site_not_joined_to_plan';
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
    blockers := blockers || 'gate_not_passed';
  END IF;
  IF 'package_closed_or_cancelled' = ANY (line_blockers) THEN
    blockers := blockers || 'package_closed_or_cancelled';
  END IF;
  IF 'site_moved_without_approval' = ANY (line_blockers) THEN
    blockers := blockers || 'site_moved_without_approval';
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
-- 'applied' being updated in place is not re-judged.
CREATE OR REPLACE FUNCTION public.site_hub_generation_guard_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b jsonb;
BEGIN
  IF NEW.status IS DISTINCT FROM 'applied' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'applied' THEN
    RETURN NEW;
  END IF;
  b := public.site_hub_generation_blockers_row(NEW.id, NEW.project_id);
  IF NOT coalesce((b ->> 'allowed')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Site Hub generation is blocked: the automation and its flow must be enabled, activation, site/wave joined to the plan and the plan gate must all stand, with no closed/cancelled package and no site moved without approval.',
      'blockers', b -> 'blockers'));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS site_hub_generation_guard ON public.rollout_plans;
CREATE TRIGGER site_hub_generation_guard
  BEFORE INSERT OR UPDATE OF status ON public.rollout_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.site_hub_generation_guard_trg();

-- One event per saved source write, through the one intake. The dedupe
-- key is deterministic per saved write, so a retry/replay duplicates
-- nothing; while the automation is disabled this writes nothing at all.
CREATE OR REPLACE FUNCTION public.site_hub_source_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; key text; proj uuid; subj jsonb; emit_err text;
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
      PERFORM public.automation_emit_event('register', ev, subj, key);
    EXCEPTION WHEN OTHERS THEN
      -- The emit failed, possibly before any outbox row existed. Record
      -- the failure in the existing outbox under the same dedupe key so
      -- the one drain retry delivers it exactly once; a row the intake
      -- did manage to write wins (ON CONFLICT DO NOTHING). If even the
      -- record cannot be written, re-raise: the source write rolls back
      -- with the error instead of silently losing its event.
      emit_err := SQLERRM;
      BEGIN
        INSERT INTO public.automation_event_outbox
          (source, event, subject, dedupe_key, status, attempts, last_error, available_at)
        VALUES ('register', ev, subj, key, 'pending', 0, emit_err, now())
        ON CONFLICT (dedupe_key) DO NOTHING;
      EXCEPTION WHEN OTHERS THEN
        BEGIN
          INSERT INTO public.automation_event_outbox
            (source, subject, dedupe_key, status, attempts, last_error, available_at)
          VALUES ('register', subj, key, 'pending', 0, emit_err, now())
          ON CONFLICT (dedupe_key) DO NOTHING;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'site hub source event % could not be emitted or recorded: %',
            NEW.id, emit_err;
        END;
      END;
      RAISE WARNING 'site hub source event % recorded for retry: %', NEW.id, emit_err;
    END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_site_hub_source_event ON public.register_records;
CREATE TRIGGER zz_site_hub_source_event
  AFTER INSERT OR UPDATE OF data, custom ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.site_hub_source_event_trg();

-- Rename/reorder of the Site Hub sub-menu list is presentation only: a
-- ui.features change confined to sections.site_hub names/scopes/
-- default_scopes emits no settings_changed event. Any other change keeps
-- the existing behaviour exactly (migration 4297 text plus this guard).
CREATE OR REPLACE FUNCTION public.automation_settings_changed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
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
    PERFORM public.automation_settings_changed_emit(NEW.key,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.value END, NEW.value,
      'settings:' || NEW.key || ':' || coalesce(extract(epoch FROM NEW.updated_at)::bigint::text, '0')
        || ':' || md5(coalesce(NEW.value::text, '')));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'automation settings_changed emit % failed: %', NEW.key, SQLERRM;
  END;
  RETURN NULL;
END $$;

GRANT SELECT ON public.rollout_plans, public.rollout_plan_lines,
  public.launch_waves, public.launch_wave_sites,
  public.pmo_stage_gate_decisions, public.automation_flows TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.site_hub_generation_blockers(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_generation_blockers_row(uuid, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_generation_guard_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.site_hub_source_event_trg() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.site_hub_generation_blockers(uuid),
    public.site_hub_generation_blockers_row(uuid, uuid),
    public.site_hub_generation_guard_trg(),
    public.site_hub_source_event_trg() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.site_hub_generation_blockers(uuid)
    TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.site_hub_generation_blockers(uuid)
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_hub_automation_generation_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12415, 'item', '9662', 'slice', 3,
          'doors', jsonb_build_array('site_hub_generation_blockers',
            'site_hub_generation_guard', 'zz_site_hub_source_event')),
        'Site Hub automation generation guard (migration 12415): existing engines only, no generation while automation/flow disabled or before activation + site/wave joined to plan + gate (INSERT and UPDATE guarded), one deduped source event under an event-type-free key with emit failures recorded in the outbox for one retry, list rename/reorder emits nothing.');
