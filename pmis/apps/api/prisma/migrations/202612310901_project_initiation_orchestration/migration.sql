-- 202612310901_project_initiation_orchestration (Master decision 585,
-- items 162-169; renumbered from 999715 on the union with main
-- b8159965: the ARC-05 naming gate refuses a new legacy number, and
-- timestamp order replays after legacy 999997, so this migration
-- carries the final automation-outbox definitions while 999997 stays
-- byte-identical to main for the installer checksum gate): the
-- automatic project-founding chain. Creating a project by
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
-- the activation decision; while the pmo.project_orchestration settings
-- are enabled this migration adds the chain proof to that same
-- transition -- a project may become 'active' only with its linked
-- package approved (approved_inactive/active), its four initiation plan
-- drafts present, its root WBS package present and its steering committee
-- present. With the settings off (the default) the existing 12085
-- activation contract is unchanged; founding itself stays unconditional.
-- Seeding is exempt, exactly as in 12085. A project inserted with no
-- creator and no signed-in actor (seed/fixture rows) founds nothing
-- until a package is linked, at which point the package trigger founds
-- the rest of the chain.
-- Number 202612310901 verified free on main b8159965 and in the
-- reservations registry 2026-12-31; timestamp order replays after
-- every legacy migration (999997 included) and after every table it
-- touches (9643 projects, 9795 gates, 12082/12083 PLC, 12221-12224
-- initiation drafts).
-- Mirror: db/sql/202612310901_project_initiation_orchestration.sql (byte-identical).
--
-- FOLDED from the duplicate orchestration carrier #4451 (its migration
-- 999695 collided with the change-control 999695 of #4444/#4447 and is
-- not used; this carrier is the orchestration survivor, #4451 closes
-- only after both survivors merge with a 100% no-loss proof): the
-- pmo.project_orchestration settings key + registry row (enabled=false
-- by default, every require_* true inside, can_execute hard false),
-- project_orchestration_readiness + signed-in readiness door (approved
-- initiation plans per domain, site WBS nodes + dictionary, configured
-- stage gates with latest decision 'go', formed steering), the
-- activation readiness guard beside the chain guard above (stricter
-- checks only while the settings are enabled; founding itself stays
-- unconditional), emit-once events at project create/activate, package
-- create/approve, plan approval and gate decision (audit + automation_event_outbox dedupe), steering_committees formation on package approval
-- with members carried from the plc22 committee, and the WBS
-- dictionary-on-publish guard. The payment-milestone half of #4451 is
-- folded into survivor #4452 (999997), which carries the identical
-- settings seed/reader and readiness/emit definitions.

CREATE OR REPLACE FUNCTION public.project_initiation_orchestrate(p_project uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  proj public.projects;
  pkg public.plc22_initiation_packages;
  actor uuid;
  steering_policy jsonb;
  gate_keys jsonb;
  first_gate jsonb;
  plan_domain text; n int;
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
          'orchestration', jsonb_build_object('migration', 202612310901,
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
    FOREACH plan_domain IN ARRAY ARRAY['risk','resource','quality','communications'] LOOP
      INSERT INTO public.initiation_ai_drafts
        (domain, status, target_place, target_ref, initiation_card_ref,
         project_ref, plc_stage_ref, plc_gate_ref, payload, diff,
         idempotency_key, proposed_by, owner_ref)
      VALUES (plan_domain, 'draft',
        'initiation_' || plan_domain || '_plan', pkg.id::text, pkg.id::text,
        proj.id::text, first_gate ->> 'gate_key', first_gate ->> 'gate_key',
        jsonb_build_object('orchestration', jsonb_build_object('migration', 202612310901,
            'source', 'project_creation', 'domain', plan_domain),
          'identity', jsonb_build_object('code', proj.code, 'nameEn', proj.name_en),
          'plan', jsonb_build_object('status', 'draft', 'official', false)),
        '[]'::jsonb,
        'orchestration:' || proj.id::text || ':' || plan_domain, actor, actor::text)
      ON CONFLICT (domain, idempotency_key) DO NOTHING;
      IF FOUND THEN
        created := jsonb_set(created, '{plans}',
          (created -> 'plans') || to_jsonb(plan_domain));
      END IF;
    END LOOP;

    -- 3. Root WBS package + first stage on the PLC record surface.
    INSERT INTO public.plc22_records
      (item_code, kind, owner_id, project_code, title, payload, idempotency_key)
    VALUES ('PLC-061', 'wbs_package', actor, proj.code,
      'Root WBS package — ' || proj.name_en,
      jsonb_build_object('orchestration', jsonb_build_object('migration', 202612310901,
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
      jsonb_build_object('orchestration', jsonb_build_object('migration', 202612310901,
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
    steering_policy := public.plc22_initiation_policy(proj.code);
    INSERT INTO public.plc22_steering_committees
      (package_id, project_id, status, quorum_percent, majority_rule,
       meeting_cadence, authority, veto_interests, deputy_may_vote, policy)
    VALUES (pkg.id, proj.id, 'forming',
      greatest(1, least(100, coalesce((steering_policy ->> 'quorumPercent')::int, 50))),
      coalesce(nullif(steering_policy ->> 'majorityRule', ''), 'simple_majority_of_eligible_votes'),
      coalesce(nullif(steering_policy ->> 'meetingCadence', ''), 'monthly_and_exception'),
      coalesce(steering_policy -> 'authorityLimits', '{}'::jsonb),
      coalesce(steering_policy -> 'vetoInterests', '["executive"]'::jsonb),
      coalesce((steering_policy ->> 'deputyMayVote')::boolean, true),
      steering_policy)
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
        'Project founding chain (202612310901): PLC package, initiation plans, WBS, stage gates, steering.',
        'deliverables', 'api');
      -- Item 19: founding itself is unconditional, its automation emit is
      -- not: while pmo.project_orchestration is OFF (the default) no event
      -- leaves through the Outbox, and the canonical dedupe below is the
      -- same key project_created uses, so one founding is ONE Outbox row.
      IF public.app_actor() IS NOT NULL
         AND coalesce((public.project_orchestration_settings() ->> 'enabled')::boolean, false)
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
-- 12085 refuses the move outside the activation decision; while the
-- orchestration settings are enabled this guard additionally refuses it
-- without the founded chain, so setting the activation flag by hand
-- cannot bypass PLC/plans/WBS/steering either. Settings off (default):
-- the 12085 contract alone governs, exactly as before 202612310901.
CREATE OR REPLACE FUNCTION public.project_activation_chain_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb;
BEGIN
  -- grant-gate: trigger guard on projects; PMO-06 one guard: activation is refused exactly
  -- when project_orchestration_readiness says not ready, raising its machine missing keys.
  -- The require_* switches govern; no hard-coded chain requirement remains here.
  IF public.app_is_seeding() OR NEW.status <> 'active' OR OLD.status = 'active' THEN
    RETURN NEW;
  END IF;
  IF NOT coalesce((public.project_orchestration_settings() ->> 'enabled')::boolean, false) THEN
    RETURN NEW;
  END IF;
  r := public.project_orchestration_readiness(NEW.id);
  IF NOT coalesce((r ->> 'ready')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/status', 'invalid',
        'Activation refused by project orchestration; missing: '
        || coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(r -> 'missing') x), '')
        || '.'))));
  END IF;
  RETURN NEW;
END $$;

-- Engines guard 10 (live triggers only shrink): the founding chain and the
-- activation chain guard ride the existing orchestration triggers below
-- (projects_orchestration_event / plc22_packages_orchestration_event /
-- projects_orchestration_guard, redefined identically in 999997), never
-- three new triggers. The drops keep an already-applied database converged.
DROP TRIGGER IF EXISTS projects_initiation_orchestration ON public.projects;
DROP TRIGGER IF EXISTS plc22_packages_initiation_orchestration
  ON public.plc22_initiation_packages;
DROP TRIGGER IF EXISTS projects_activation_chain_guard ON public.projects;
DROP TRIGGER IF EXISTS projects_activation_guard_chain ON public.projects;

-- Founding now links a package to every created project, so the 9796
-- ON DELETE RESTRICT package link would make every founded project
-- undeletable. Match the steering-committee link (9796): deleting a
-- project unlinks its initiation package, whose code/history stay and
-- can be re-linked; nothing is cascade-deleted.
DO $$ BEGIN
  IF to_regclass('public.plc22_initiation_packages') IS NOT NULL
     AND to_regclass('public.projects') IS NOT NULL THEN
    ALTER TABLE public.plc22_initiation_packages
      DROP CONSTRAINT IF EXISTS plc22_initiation_packages_project_id_fkey;
    ALTER TABLE public.plc22_initiation_packages
      ADD CONSTRAINT plc22_initiation_packages_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE SET NULL;
  END IF;
END $$;


-- ------------------------------------------------------------ folded #4451
-- ------------------------------------------------------------ settings
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('pmo.project_orchestration',
   '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb,
   'Project establishment orchestration (PLC -> initiation plans -> WBS -> stage gates -> steering) and payment milestones (folded from duplicate #4451 into survivors #4450/#4452). Off by default; every require_* defaults true. Edited only through admin_save_setting.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.project_orchestration', 'pmo', 'object',
   '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb,
   'admin_save_setting', '/settings/approval-limits',
   'Project establishment orchestration and payment milestones (folded from duplicate #4451 into survivors #4450/#4452): the PLC -> initiation plans -> WBS -> stage gates -> steering chain enforced at activation, and PO/IPC-linked payment milestones with optional computational weight. Off by default.',
   'settings registry project orchestration key (202612310901/999997)', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_plc_package","require_initiation_plans","require_wbs","require_stage_gates","require_steering","payment_milestone","can_execute"]}'::jsonb,
   '{"control":"json","section":"pmo/governance","label_en":"Project orchestration & payment milestones","label_ar":"تنسيق تأسيس المشروع ومراحل الدفع","order":104}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/approval-limits","en":"Approval limits and PMO governance settings","ar":"حدود الاعتماد وإعدادات حوكمة PMO"},{"surface":"api","route":"pmo/plc-creation","en":"PLC initiation and activation doors","ar":"أبواب بدء PLC والتفعيل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.project_orchestration_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled": false, "require_plc_package": true, "require_initiation_plans": true, "initiation_plan_domains": ["risk", "resource", "quality", "communications"], "require_wbs": true, "require_wbs_dictionary": true, "require_stage_gates": true, "stage_gate_keys": ["idea", "business_case", "plan"], "require_steering": true, "payment_milestone": {"enabled": true, "require_po": true, "require_ipc": true, "require_approval": true, "weight_group": null}, "can_execute": false}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.project_orchestration';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  -- can_execute is never configurable: hard false whatever was stored.
  RETURN (d || v) || jsonb_build_object(
    'payment_milestone', (d -> 'payment_milestone') || coalesce(v -> 'payment_milestone', '{}'::jsonb),
    'can_execute', false);
END $$;

-- ------------------------------------------------------------ readiness
CREATE OR REPLACE FUNCTION public.project_orchestration_readiness(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  proj public.projects%ROWTYPE; pkg public.plc22_initiation_packages%ROWTYPE;
  missing text[] := '{}'; plans jsonb := '{}'::jsonb; gates jsonb := '{}'::jsonb;
  dom text; gk text; ok boolean; wbs_count int; dict_missing int; steering_ok boolean;
BEGIN
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  IF proj.id IS NULL THEN
    RETURN jsonb_build_object('project_id', p_project, 'enabled', (st ->> 'enabled')::boolean,
      'ready', false, 'missing', jsonb_build_array('project'), 'can_execute', false);
  END IF;
  SELECT * INTO pkg FROM public.plc22_initiation_packages
   WHERE project_id = p_project AND status IN ('approved_inactive', 'active')
   ORDER BY updated_at DESC LIMIT 1;
  IF (st ->> 'require_plc_package')::boolean AND pkg.id IS NULL THEN
    missing := missing || 'plc_package'::text;
  END IF;
  IF (st ->> 'require_initiation_plans')::boolean THEN
    FOR dom IN SELECT jsonb_array_elements_text(coalesce(st -> 'initiation_plan_domains', '[]'::jsonb)) LOOP
      SELECT EXISTS (SELECT 1 FROM public.initiation_ai_drafts d
                      WHERE d.domain = dom AND d.status = 'approved'
                        AND (d.project_ref IN (p_project::text, proj.code)
                             OR (pkg.id IS NOT NULL AND d.initiation_card_ref = pkg.id::text)))
        INTO ok;
      plans := plans || jsonb_build_object(dom, ok);
      IF NOT ok THEN missing := missing || ('initiation_plan:' || dom); END IF;
    END LOOP;
  END IF;
  SELECT count(*), count(*) FILTER (WHERE n.node_kind IN ('work_package', 'milestone')
        AND (nullif(btrim(coalesce(n.dictionary_description, '')), '') IS NULL
             OR nullif(btrim(coalesce(n.acceptance_criteria, '')), '') IS NULL))
    INTO wbs_count, dict_missing
    FROM public.pmo_wbs_nodes n JOIN public.sites s ON s.id = n.site_id
   WHERE s.project_id = p_project AND n.removed_at IS NULL;
  IF (st ->> 'require_wbs')::boolean AND (wbs_count = 0 OR NOT EXISTS (
       SELECT 1 FROM public.plc22_records
        WHERE project_code = proj.code AND kind = 'wbs_package' AND deleted_at IS NULL)) THEN
    -- PMO-06: the root WBS package is part of require_wbs, reported as the one machine key 'wbs'.
    missing := missing || 'wbs'::text;
  END IF;
  IF (st ->> 'require_wbs')::boolean AND (st ->> 'require_wbs_dictionary')::boolean
     AND wbs_count > 0 AND dict_missing > 0 THEN
    missing := missing || 'wbs_dictionary'::text;
  END IF;
  IF (st ->> 'require_stage_gates')::boolean THEN
    FOR gk IN SELECT jsonb_array_elements_text(coalesce(st -> 'stage_gate_keys', '[]'::jsonb)) LOOP
      SELECT (SELECT d.decision FROM public.pmo_stage_gate_decisions d
               WHERE d.gate_key = gk AND d.subject_kind = 'project' AND d.subject_id = p_project
               ORDER BY d.round DESC LIMIT 1) = 'go' INTO ok;
      gates := gates || jsonb_build_object(gk, coalesce(ok, false));
      IF NOT coalesce(ok, false) THEN missing := missing || ('stage_gate:' || gk); END IF;
    END LOOP;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.steering_committees c
                  WHERE c.enabled AND c.scope_kind = 'project' AND c.project_code = proj.code)
      OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                  WHERE c.project_id = p_project AND c.status IN ('formed', 'active'))
    INTO steering_ok;
  IF (st ->> 'require_steering')::boolean AND NOT steering_ok THEN
    missing := missing || 'steering'::text;
  END IF;
  RETURN jsonb_build_object('project_id', p_project, 'project_code', proj.code,
    'enabled', (st ->> 'enabled')::boolean, 'ready', cardinality(missing) = 0,
    'missing', to_jsonb(missing),
    'settings', st,
    'checks', jsonb_build_object('plc_package', pkg.id IS NOT NULL,
      'initiation_plans', plans, 'wbs_nodes', wbs_count,
      'wbs_dictionary_missing', dict_missing, 'stage_gates', gates,
      'steering', steering_ok),
    'can_execute', false);
END $$;

-- Signed-in read door: project membership or System Admin, nothing wider.
CREATE OR REPLACE FUNCTION public.project_orchestration_readiness_json(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR EXISTS (SELECT 1 FROM public.project_members pm
                      WHERE pm.project_id = p_project AND pm.user_id = actor)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN public.project_orchestration_readiness(p_project);
END $$;

-- ------------------------------------------------------------ emit (once)
CREATE OR REPLACE FUNCTION public.project_orchestration_emit(
  p_project uuid, p_event text, p_dedupe text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inserted boolean := false; emit jsonb; v_dedupe text;
BEGIN
  -- grant-gate: internal emit door; EXECUTE is revoked from PUBLIC below
  -- and granted to sham_definer only, so only the orchestration trigger
  -- functions in this migration can call it, and it writes only the
  -- deduped automation Outbox row plus its audit marker.
  IF NOT (public.project_orchestration_settings() ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'disabled', 'event', p_event, 'can_execute', false);
  END IF;
  -- Item 19: automation_event_outbox is the ONE automation queue. The
  -- integration outbox is for ERP linkage and never carries this event;
  -- project_created and the founding emit share the canonical dedupe
  -- 'project-initiation:<project>', so the same founding emitted by two
  -- doors is one Outbox row, never two.
  v_dedupe := CASE WHEN p_event = 'project_created'
                   THEN 'project-initiation:' || p_project::text ELSE p_dedupe END;
  IF EXISTS (SELECT 1 FROM public.audit_log
              WHERE action = 'project_orchestration_' || p_event
                AND entity_id = p_project::text
                AND after ->> 'dedupe_key' = v_dedupe) THEN
    RETURN jsonb_build_object('status', 'duplicate', 'event', p_event,
      'dedupe_key', v_dedupe, 'can_execute', false);
  END IF;
  emit := public.automation_emit_event('pmo', 'project_orchestration_' || p_event,
    coalesce(p_payload, '{}'::jsonb) || jsonb_build_object(
      'occurrence_key', v_dedupe, 'event', p_event,
      'project_id', p_project::text, 'can_execute', false), v_dedupe);
  IF coalesce(emit ->> 'status', '') IN ('off', 'suppressed') THEN
    -- OFF gate spoke: no audit marker, so a later re-emit after the admin
    -- enables the intake is not lost as a false duplicate.
    RETURN jsonb_build_object('status', emit ->> 'status', 'event', p_event,
      'dedupe_key', v_dedupe, 'emit', emit, 'can_execute', false);
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  SELECT 'project_orchestration_' || p_event, 'project', p_project::text,
         coalesce(p_payload, '{}'::jsonb) || jsonb_build_object(
           'dedupe_key', v_dedupe, 'can_execute', false,
           'readiness', public.project_orchestration_readiness(p_project)),
         'Project orchestration event ' || p_event || ' (migration 202612310901/999997).'
   WHERE NOT EXISTS (SELECT 1 FROM public.audit_log
                      WHERE action = 'project_orchestration_' || p_event
                        AND entity_id = p_project::text
                        AND after ->> 'dedupe_key' = v_dedupe);
  inserted := FOUND;
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'emitted' ELSE 'duplicate' END,
    'event', p_event, 'dedupe_key', v_dedupe, 'emit', emit, 'can_execute', false);
END $$;

-- Form the steering_committees row for an approved package when absent.
CREATE OR REPLACE FUNCTION public.project_orchestration_ensure_steering(p_package uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  pkg public.plc22_initiation_packages%ROWTYPE; proj public.projects%ROWTYPE;
  v_code text; v_id uuid; plc_committee uuid;
BEGIN
  -- grant-gate: internal steering-shell door; EXECUTE is revoked from
  -- PUBLIC below and granted to sham_definer only, so only the founding
  -- chain trigger functions in this migration can call it.
  IF NOT ((st ->> 'enabled')::boolean AND (st ->> 'require_steering')::boolean) THEN
    RETURN NULL; END IF;
  SELECT * INTO pkg FROM public.plc22_initiation_packages WHERE id = p_package;
  IF pkg.id IS NULL OR pkg.project_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO proj FROM public.projects WHERE id = pkg.project_id;
  IF proj.id IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM public.steering_committees
   WHERE scope_kind = 'project' AND project_code = proj.code ORDER BY created_at LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_code := left('p-' || lower(regexp_replace(proj.code, '[^A-Za-z0-9_-]', '-', 'g')), 64);
  INSERT INTO public.steering_committees (code, name_en, scope_kind, project_code, created_by)
  VALUES (v_code, 'Steering Committee - ' || proj.name_en, 'project', proj.code, pkg.created_by)
  ON CONFLICT (code) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.steering_committees WHERE code = v_code;
  END IF;
  SELECT id INTO plc_committee FROM public.plc22_steering_committees WHERE package_id = pkg.id;
  IF v_id IS NOT NULL AND plc_committee IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    SELECT v_id, m.user_id,
           CASE WHEN m.interest = 'executive' THEN 'sponsor' ELSE 'member' END, 'active'
      FROM public.plc22_steering_members m
     WHERE m.committee_id = plc_committee AND m.status = 'active'
    ON CONFLICT (committee_id, user_id) DO NOTHING;
  END IF;
  RETURN v_id;
END $$;

-- ------------------------------------------------------------ triggers: chain
CREATE OR REPLACE FUNCTION public.project_orchestration_project_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.project_orchestration_settings(); r jsonb;
BEGIN
  -- grant-gate: trigger guard on projects; refuses activation while the
  -- orchestration chain is incomplete, beside the 12085 guard.
  IF (st ->> 'enabled')::boolean AND NOT public.app_is_seeding()
     AND NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status <> 'active') THEN
    r := public.project_orchestration_readiness(NEW.id);
    IF NOT coalesce((r ->> 'ready')::boolean, false) THEN
      -- PMO-06 one guard (folded project_activation_chain_guard): refuse
      -- exactly when readiness says not ready, naming its machine keys.
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/status', 'invalid',
          'Activation refused by project orchestration; missing: '
          || coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(r -> 'missing') x), '')
          || '.'))));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_orchestration_guard ON public.projects;
CREATE TRIGGER projects_orchestration_guard
  BEFORE INSERT OR UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_project_guard();

CREATE OR REPLACE FUNCTION public.project_orchestration_project_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Founding chain first (folded projects_initiation_orchestration
    -- trigger): PLC package, plans, WBS, stage gates, steering, in the
    -- same transaction as the project insert, by any door.
    IF coalesce(current_setting('app.initiation_orchestration', true), '') <> '1'
       AND NOT public.app_is_seeding()
       AND to_regprocedure('public.project_initiation_orchestrate(uuid)') IS NOT NULL THEN
      PERFORM public.project_initiation_orchestrate(NEW.id);
    END IF;
    PERFORM public.project_orchestration_emit(NEW.id, 'project_created',
      'orchestration:project_created:' || NEW.id::text,
      jsonb_build_object('project_code', NEW.code, 'status', NEW.status));
  ELSIF NEW.status = 'active' AND OLD.status <> 'active' THEN
    PERFORM public.project_orchestration_emit(NEW.id, 'project_activated',
      'orchestration:project_activated:' || NEW.id::text,
      jsonb_build_object('project_code', NEW.code, 'status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_orchestration_event ON public.projects;
CREATE TRIGGER projects_orchestration_event
  AFTER INSERT OR UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_project_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_package_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE dom text;
BEGIN
  IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
  -- Founding chain on package link/approval (folded
  -- plc22_packages_initiation_orchestration trigger).
  IF coalesce(current_setting('app.initiation_orchestration', true), '') <> '1'
     AND NOT public.app_is_seeding()
     AND to_regprocedure('public.project_initiation_orchestrate(uuid)') IS NOT NULL THEN
    PERFORM public.project_initiation_orchestrate(NEW.project_id);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.project_orchestration_emit(NEW.project_id, 'plc_package_' || NEW.status,
      'orchestration:plc_package:' || NEW.id::text || ':' || NEW.status || ':' || NEW.version::text,
      jsonb_build_object('package_id', NEW.id, 'status', NEW.status));
    IF NEW.status = 'approved_inactive' THEN
      PERFORM public.project_orchestration_ensure_steering(NEW.id);
      FOR dom IN SELECT jsonb_array_elements_text(coalesce(
          public.project_orchestration_settings() -> 'initiation_plan_domains', '[]'::jsonb)) LOOP
        PERFORM public.project_orchestration_emit(NEW.project_id, 'initiation_plan_required',
          'orchestration:initiation_plan_required:' || NEW.id::text || ':' || dom,
          jsonb_build_object('package_id', NEW.id, 'domain', dom));
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS plc22_packages_orchestration_event ON public.plc22_initiation_packages;
CREATE TRIGGER plc22_packages_orchestration_event
  AFTER INSERT OR UPDATE OF project_id, status ON public.plc22_initiation_packages
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_package_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_plan_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE proj uuid;
BEGIN
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    SELECT id INTO proj FROM public.projects
     WHERE id::text = NEW.project_ref OR code = NEW.project_ref LIMIT 1;
    IF proj IS NOT NULL THEN
      PERFORM public.project_orchestration_emit(proj, 'initiation_plan_approved',
        'orchestration:initiation_plan_approved:' || NEW.id::text,
        jsonb_build_object('draft_id', NEW.id, 'domain', NEW.domain));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS initiation_drafts_orchestration_event ON public.initiation_ai_drafts;
CREATE TRIGGER initiation_drafts_orchestration_event
  AFTER UPDATE OF status ON public.initiation_ai_drafts
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_plan_event();

CREATE OR REPLACE FUNCTION public.project_orchestration_gate_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.subject_kind = 'project' THEN
    PERFORM public.project_orchestration_emit(NEW.subject_id, 'stage_gate_decided',
      'orchestration:stage_gate_decided:' || NEW.id::text,
      jsonb_build_object('decision_id', NEW.id, 'gate_key', NEW.gate_key,
        'decision', NEW.decision, 'round', NEW.round));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stage_gate_decisions_orchestration_event ON public.pmo_stage_gate_decisions;
CREATE TRIGGER stage_gate_decisions_orchestration_event
  AFTER INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.project_orchestration_gate_event();

-- Guard: WBS dictionary on publish (folded #4451). This timestamp
-- migration replays after legacy 999997 on fresh and existing
-- databases alike, and re-running it must never regress the wider
-- dictionary + pay/close guard 999997 installed, so the
-- dictionary-only definition below is installed only while
-- payment_milestone_validate is absent. The trigger is (re)bound
-- either way.
DO $guard_install$ BEGIN
  IF to_regprocedure('public.payment_milestone_validate(uuid)') IS NULL THEN
    EXECUTE $guard_def$
CREATE OR REPLACE FUNCTION public.pmo_wbs_node_orchestration_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.project_orchestration_settings(); v jsonb;
BEGIN
  -- grant-gate: trigger guard on pmo_wbs_nodes; dictionary and payment links only.
  IF (st ->> 'enabled')::boolean AND NOT public.app_is_seeding() THEN
    IF (st ->> 'require_wbs_dictionary')::boolean
       AND NEW.node_kind IN ('work_package', 'milestone')
       AND NEW.status IN ('active', 'done') AND NEW.removed_at IS NULL
       AND (nullif(btrim(coalesce(NEW.dictionary_description, '')), '') IS NULL
            OR nullif(btrim(coalesce(NEW.acceptance_criteria, '')), '') IS NULL) THEN
      RAISE EXCEPTION 'wbs dictionary: description and acceptance criteria are required before publish'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
$guard_def$;
  END IF;
END $guard_install$;
DROP TRIGGER IF EXISTS pmo_wbs_nodes_orchestration_guard ON public.pmo_wbs_nodes;
CREATE TRIGGER pmo_wbs_nodes_orchestration_guard
  BEFORE INSERT OR UPDATE ON public.pmo_wbs_nodes
  FOR EACH ROW EXECUTE FUNCTION public.pmo_wbs_node_orchestration_guard();


DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'project_orchestration_settings()',
    'project_orchestration_readiness(uuid)',
    'project_orchestration_readiness_json(uuid)',
    'project_orchestration_emit(uuid,text,text,jsonb)',
    'project_orchestration_ensure_steering(uuid)',
    'project_orchestration_project_guard()',
    'project_orchestration_project_event()',
    'project_orchestration_package_event()',
    'project_orchestration_plan_event()',
    'project_orchestration_gate_event()',
    'pmo_wbs_node_orchestration_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.project_orchestration_readiness_json(uuid) TO %I', r);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  ALTER FUNCTION public.project_initiation_orchestrate(uuid) OWNER TO sham_definer;
  ALTER FUNCTION public.project_initiation_chain_trg() OWNER TO sham_definer;
  ALTER FUNCTION public.project_activation_chain_guard() OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.project_initiation_orchestrate(uuid),
    public.project_initiation_chain_trg(),
    public.project_activation_chain_guard() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.project_initiation_orchestrate(uuid)
    TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.project_initiation_orchestrate(uuid)
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('project_initiation_orchestration_applied', 'workflow', NULL,
        jsonb_build_object('migration', 202612310901,
          'chain', jsonb_build_array('plc_package', 'initiation_plans_12221_12224',
            'wbs_root', 'stage_gates_9795', 'steering_12083')),
        'Project founding orchestration (migration 202612310901): creation/approval founds the PLC package, four initiation plan drafts, root WBS + first stage, bound stage gates and the steering shell on existing tables only; activation requires the chain.');
