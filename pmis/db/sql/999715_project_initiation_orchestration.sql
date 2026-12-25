-- 999715_project_initiation_orchestration (Master decision 585, items
-- 162-169): the automatic project-founding chain. Creating a project by
-- ANY door (the direct PMO project door included) or approving an
-- initiation package now founds, in the same transaction and on the
-- existing tables only:
--   PLC initiation package (12083 plc22_initiation_packages, linked to the
--     project; an existing package for the code is linked, never doubled)
--   -> the four initiation plans as governed drafts (12221-12224
--     initiation_ai_drafts: risk, resource, quality, communications;
--     drafts only, never official, never self-approving)
--   -> the root WBS package + first stage records (12082 plc22_records
--     kinds 'wbs_package' / 'stage', the PLC WBS surface; site WBS nodes
--     stay per-site in 9648 and are not fabricated here)
--   -> the stage gates bound to the project (9795 definitions; the gate
--     state is the latest decision per gate, so no decision is fabricated:
--     the ordered gate keys + first-gate entry evidence are recorded on
--     the package payload/deficiencies and the chain event, and
--     pmo_stage_gate_state reads the bound sequence live)
--   -> the Steering Committee shell (12083 plc22_steering_committees,
--     status 'forming', stored-policy snapshot; members/chair come from
--     the initiation package save, formation stays the approval decision).
-- No new table, engine, committee, queue or settings key. One plc22_events
-- row, one audit row and one deduplicated automation_emit_event intake
-- event ('pmo' / 'project_initiation_orchestrated', occurrence
-- 'project-initiation:<project_id>') per founding; re-running the chain
-- (approval after creation, redelivery, repair) creates nothing twice:
-- every step is keyed (package code, draft domain+idempotency key, record
-- owner+item+kind+idempotency key, committee package_id).
-- Bypass closure: 12085 already refuses a direct move to 'active' outside
-- the activation decision; this migration adds the chain proof to that
-- same transition -- a project may become 'active' only with its linked
-- package approved (approved_inactive/active), its four initiation plan
-- drafts present, its root WBS package present and its steering committee
-- present. Seeding is exempt, exactly as in 12085. A project inserted
-- with no creator and no signed-in actor (seed/fixture rows) founds
-- nothing until a package is linked, at which point the package trigger
-- founds the rest of the chain; activation stays blocked until then.
-- Number 999715 verified free on main c33874e39105, in the reservations
-- registry and in open-PR titles 2026-12-25; sorts after 999711 and
-- before the 9997 policy sweep / 9998 definer patch in lexicographic
-- order, and after every table it touches (9643 projects, 9795 gates,
-- 12082/12083 PLC, 12221-12224 initiation drafts).
-- Mirror: db/sql/999715_project_initiation_orchestration.sql (byte-identical).

CREATE OR REPLACE FUNCTION public.project_initiation_orchestrate(p_project uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  proj public.projects;
  pkg public.plc22_initiation_packages;
  actor uuid;
  policy jsonb;
  gate_keys jsonb;
  first_gate jsonb;
  domain text; n int;
  created jsonb := '{"package":false,"plans":[],"wbs":false,"stage":false,"steering":false}'::jsonb;
BEGIN
  -- grant-gate: founding chain over existing PLC/initiation/WBS/gate/
  -- steering tables only; no new grant surface beyond the definer doors.
  IF coalesce(current_setting('app.initiation_orchestration', true), '') = '1' THEN
    RETURN jsonb_build_object('orchestrated', false, 'reason', 'reentrant');
  END IF;
  IF public.app_is_seeding() THEN
    RETURN jsonb_build_object('orchestrated', false, 'reason', 'seeding');
  END IF;
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  IF proj IS NULL THEN
    RETURN jsonb_build_object('orchestrated', false, 'reason', 'no_project');
  END IF;
  actor := coalesce(proj.created_by, public.app_actor());
  SELECT * INTO pkg FROM public.plc22_initiation_packages
   WHERE project_id = proj.id OR code = proj.code
   ORDER BY (project_id = proj.id) DESC LIMIT 1;
  IF actor IS NULL THEN
    actor := pkg.created_by;
  END IF;
  IF actor IS NULL THEN
    RETURN jsonb_build_object('orchestrated', false, 'reason', 'no_actor',
      'project_id', proj.id);
  END IF;

  PERFORM set_config('app.initiation_orchestration', '1', true);
  BEGIN
    SELECT coalesce(jsonb_agg(g.gate_key ORDER BY g.sequence), '[]'::jsonb)
      INTO gate_keys
      FROM public.pmo_stage_gate_definitions g WHERE g.is_active;
    SELECT jsonb_build_object('gate_key', g.gate_key, 'sequence', g.sequence,
             'entry_evidence', g.entry_evidence, 'exit_evidence', g.exit_evidence)
      INTO first_gate
      FROM public.pmo_stage_gate_definitions g WHERE g.is_active
     ORDER BY g.sequence LIMIT 1;

    -- 1. PLC initiation package: link the existing one for this code, or
    -- found a draft package bound to the project. The deficiencies name
    -- exactly what a human still owes (sponsor, steering members, first
    -- gate entry evidence); nothing is silently completed.
    IF pkg IS NULL THEN
      INSERT INTO public.plc22_initiation_packages
        (project_id, code, status, payload, deficiencies, idempotency_key, created_by)
      VALUES (proj.id, proj.code, 'draft',
        jsonb_build_object(
          'identity', jsonb_build_object('code', proj.code, 'nameEn', proj.name_en,
            'nameAr', proj.name_ar, 'type', coalesce(proj.project_type, 'delivery')),
          'orchestration', jsonb_build_object('migration', 999715,
            'source', 'project_creation', 'stage_gates', gate_keys,
            'first_gate', first_gate,
            'initiation_plans', jsonb_build_array('risk','resource','quality','communications'),
            'wbs', 'root_package', 'steering', 'forming')),
        jsonb_build_array(
          jsonb_build_object('key', 'executive_sponsor', 'label_en', 'Name the primary Executive Sponsor', 'label_ar', 'تسمية الراعي التنفيذي الأساسي'),
          jsonb_build_object('key', 'steering_members', 'label_en', 'Form the Steering Committee members', 'label_ar', 'تشكيل أعضاء اللجنة التوجيهية'),
          jsonb_build_object('key', 'first_gate_entry_evidence', 'label_en', 'Provide the first stage-gate entry evidence', 'label_ar', 'تقديم أدلة دخول أول بوابة مرحلية')),
        'orchestration:' || proj.id::text, actor)
      ON CONFLICT (code) DO NOTHING
      RETURNING * INTO pkg;
      IF pkg IS NULL THEN
        SELECT * INTO pkg FROM public.plc22_initiation_packages WHERE code = proj.code;
      ELSE
        created := jsonb_set(created, '{package}', 'true'::jsonb);
      END IF;
    END IF;
    IF pkg.project_id IS NULL THEN
      UPDATE public.plc22_initiation_packages
         SET project_id = proj.id, updated_at = now()
       WHERE id = pkg.id RETURNING * INTO pkg;
    END IF;

    -- 2. The four initiation plans (12221-12224) as governed drafts bound
    -- to the package, the project and the first gate. Drafts only.
    FOREACH domain IN ARRAY ARRAY['risk','resource','quality','communications'] LOOP
      INSERT INTO public.initiation_ai_drafts
        (domain, status, target_place, target_ref, initiation_card_ref,
         project_ref, plc_stage_ref, plc_gate_ref, payload, diff,
         idempotency_key, proposed_by, owner_ref)
      VALUES (domain, 'draft',
        'initiation_' || domain || '_plan', pkg.id::text, pkg.id::text,
        proj.id::text, first_gate ->> 'gate_key', first_gate ->> 'gate_key',
        jsonb_build_object('orchestration', jsonb_build_object('migration', 999715,
            'source', 'project_creation', 'domain', domain),
          'identity', jsonb_build_object('code', proj.code, 'nameEn', proj.name_en),
          'plan', jsonb_build_object('status', 'draft', 'official', false)),
        '[]'::jsonb,
        'orchestration:' || proj.id::text || ':' || domain, actor, actor::text)
      ON CONFLICT (domain, idempotency_key) DO NOTHING;
      IF FOUND THEN
        created := jsonb_set(created, '{plans}',
          (created -> 'plans') || to_jsonb(domain));
      END IF;
    END LOOP;

    -- 3. Root WBS package + first stage on the PLC record surface.
    INSERT INTO public.plc22_records
      (item_code, kind, owner_id, project_code, title, payload, idempotency_key)
    VALUES ('PLC-061', 'wbs_package', actor, proj.code,
      'Root WBS package — ' || proj.name_en,
      jsonb_build_object('orchestration', jsonb_build_object('migration', 999715,
          'source', 'project_creation'),
        'project_id', proj.id, 'package_id', pkg.id, 'stage_gates', gate_keys),
      'orchestration:' || proj.id::text || ':wbs')
    ON CONFLICT (owner_id, item_code, kind, idempotency_key)
      WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    created := jsonb_set(created, '{wbs}', to_jsonb(n > 0));
    INSERT INTO public.plc22_records
      (item_code, kind, owner_id, project_code, title, payload, idempotency_key)
    VALUES ('PLC-061', 'stage', actor, proj.code,
      'First stage — ' || coalesce(first_gate ->> 'gate_key', 'initiation'),
      jsonb_build_object('orchestration', jsonb_build_object('migration', 999715,
          'source', 'project_creation'),
        'project_id', proj.id, 'package_id', pkg.id, 'first_gate', first_gate,
        'stage_gates', gate_keys),
      'orchestration:' || proj.id::text || ':stage')
    ON CONFLICT (owner_id, item_code, kind, idempotency_key)
      WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    created := jsonb_set(created, '{stage}', to_jsonb(n > 0));

    -- 4. Steering Committee shell (12083) with the stored-policy snapshot.
    -- Formation (members, chair, formed/active) stays with the package
    -- save and the approval/activation decisions; an existing committee
    -- is only linked to the project, never reset.
    policy := public.plc22_initiation_policy(proj.code);
    INSERT INTO public.plc22_steering_committees
      (package_id, project_id, status, quorum_percent, majority_rule,
       meeting_cadence, authority, veto_interests, deputy_may_vote, policy)
    VALUES (pkg.id, proj.id, 'forming',
      greatest(1, least(100, coalesce((policy ->> 'quorumPercent')::int, 50))),
      coalesce(nullif(policy ->> 'majorityRule', ''), 'simple_majority_of_eligible_votes'),
      coalesce(nullif(policy ->> 'meetingCadence', ''), 'monthly_and_exception'),
      coalesce(policy -> 'authorityLimits', '{}'::jsonb),
      coalesce(policy -> 'vetoInterests', '["executive"]'::jsonb),
      coalesce((policy ->> 'deputyMayVote')::boolean, true),
      policy)
    ON CONFLICT (package_id) DO UPDATE
      SET project_id = coalesce(public.plc22_steering_committees.project_id, EXCLUDED.project_id),
          updated_at = public.plc22_steering_committees.updated_at;
    created := jsonb_set(created, '{steering}',
      to_jsonb((created ->> 'package')::boolean
        OR jsonb_array_length(created -> 'plans') > 0
        OR (created ->> 'wbs')::boolean));

    -- One event + one audit row + one deduplicated intake event per
    -- founding that actually created a link; a pure re-run is silent.
    IF (created ->> 'package')::boolean
       OR jsonb_array_length(created -> 'plans') > 0
       OR (created ->> 'wbs')::boolean OR (created ->> 'stage')::boolean THEN
      INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
      VALUES (NULL, 'INIT-01', 'initiation_orchestrated', actor,
        jsonb_build_object('project_id', proj.id, 'package_id', pkg.id,
          'code', proj.code, 'created', created, 'stage_gates', gate_keys,
          'first_gate', first_gate ->> 'gate_key'));
      INSERT INTO public.audit_log
        (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
      VALUES ('project_initiation_orchestrated', 'project', proj.id::text, actor,
        jsonb_build_object('package_id', pkg.id, 'code', proj.code,
          'created', created, 'stage_gates', gate_keys),
        'Project founding chain (999715): PLC package, initiation plans, WBS, stage gates, steering.',
        'deliverables', 'api');
      IF public.app_actor() IS NOT NULL
         AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
        EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
          USING 'pmo', 'project_initiation_orchestrated',
            jsonb_build_object('occurrence_key', 'project-initiation:' || proj.id::text,
              'project_id', proj.id::text, 'package_id', pkg.id::text,
              'code', proj.code, 'label', proj.code),
            'project-initiation:' || proj.id::text;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.initiation_orchestration', '', true);
    RAISE;
  END;
  PERFORM set_config('app.initiation_orchestration', '', true);
  RETURN jsonb_build_object('orchestrated', true, 'project_id', proj.id,
    'package_id', pkg.id, 'created', created, 'stage_gates', gate_keys);
END $$;

CREATE OR REPLACE FUNCTION public.project_initiation_chain_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: trigger founding the existing PLC chain on project
  -- creation / package link; writes only through the definer chain door.
  IF coalesce(current_setting('app.initiation_orchestration', true), '') = '1'
     OR public.app_is_seeding() THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'projects' THEN
    PERFORM public.project_initiation_orchestrate(NEW.id);
  ELSIF NEW.project_id IS NOT NULL THEN
    PERFORM public.project_initiation_orchestrate(NEW.project_id);
  END IF;
  RETURN NEW;
END $$;

-- Chain proof on the one transition that matters: becoming 'active'.
-- 12085 refuses the move outside the activation decision; this guard
-- additionally refuses it without the founded chain, so setting the
-- activation flag by hand cannot bypass PLC/plans/WBS/steering either.
CREATE OR REPLACE FUNCTION public.project_activation_chain_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pkg public.plc22_initiation_packages; missing text[] := '{}';
BEGIN
  -- grant-gate: trigger guard on projects; reads the existing chain
  -- tables and refuses activation without them, writes nothing.
  IF public.app_is_seeding() OR NEW.status <> 'active' OR OLD.status = 'active' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO pkg FROM public.plc22_initiation_packages
   WHERE project_id = NEW.id ORDER BY created_at LIMIT 1;
  IF pkg IS NULL OR pkg.status NOT IN ('approved_inactive', 'active') THEN
    missing := array_append(missing, 'approved PLC initiation package');
  END IF;
  IF pkg IS NOT NULL THEN
    IF (SELECT count(DISTINCT domain) FROM public.initiation_ai_drafts
         WHERE initiation_card_ref = pkg.id::text
           AND status NOT IN ('rejected', 'undone')) < 4 THEN
      missing := array_append(missing, 'initiation plans (risk, resource, quality, communications)');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.plc22_steering_committees
                    WHERE package_id = pkg.id) THEN
      missing := array_append(missing, 'steering committee');
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plc22_records
                  WHERE project_code = NEW.code AND kind = 'wbs_package'
                    AND deleted_at IS NULL) THEN
    missing := array_append(missing, 'root WBS package');
  END IF;
  IF array_length(missing, 1) IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/status', 'invalid',
        'Activation requires the founded initiation chain; missing: '
        || array_to_string(missing, ', ') || '.'))));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS projects_initiation_orchestration ON public.projects;
CREATE TRIGGER projects_initiation_orchestration
  AFTER INSERT ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_initiation_chain_trg();
DROP TRIGGER IF EXISTS plc22_packages_initiation_orchestration
  ON public.plc22_initiation_packages;
CREATE TRIGGER plc22_packages_initiation_orchestration
  AFTER INSERT OR UPDATE OF project_id, status ON public.plc22_initiation_packages
  FOR EACH ROW EXECUTE FUNCTION public.project_initiation_chain_trg();
DROP TRIGGER IF EXISTS projects_activation_chain_guard ON public.projects;
CREATE TRIGGER projects_activation_chain_guard
  BEFORE UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_activation_chain_guard();

DO $$ BEGIN
  ALTER FUNCTION public.project_initiation_orchestrate(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.project_initiation_chain_trg() OWNER TO pmis_definer;
  ALTER FUNCTION public.project_activation_chain_guard() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.project_initiation_orchestrate(uuid),
    public.project_initiation_chain_trg(),
    public.project_activation_chain_guard() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.project_initiation_orchestrate(uuid)
    TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.project_initiation_orchestrate(uuid)
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('project_initiation_orchestration_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999715,
          'chain', jsonb_build_array('plc_package', 'initiation_plans_12221_12224',
            'wbs_root', 'stage_gates_9795', 'steering_12083')),
        'Project founding orchestration (migration 999715): creation/approval founds the PLC package, four initiation plan drafts, root WBS + first stage, bound stage gates and the steering shell on existing tables only; activation requires the chain.');
