-- 202612311822_dom08_project_activate (DOM-08): a project created from
-- an accepted demand or POST /pmo/projects could never be activated —
-- the only path to active was an initiation package, and a package
-- always created its own new project and refused an existing code.
-- project_activate is the direct activation door (PMO approve right,
-- separation from the creator, orchestration readiness checked only
-- when orchestration is enabled, session flag, audit; the existing
-- project_activated event fires from the projects trigger). The
-- initiation decide door is re-issued so a package adopts an existing
-- draft project named by payload.identity.projectId instead of
-- inserting a second one.
-- Mirror: prisma migration byte-identical. RESET: settings KEEP.

CREATE OR REPLACE FUNCTION public.project_activate(
  p_project uuid, p_reason text, p_version int DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.plc22_initiation_actor('approve');
  proj public.projects%ROWTYPE;
  st jsonb := public.project_orchestration_settings();
  r jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'project activation: reason required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO proj FROM public.projects WHERE id = p_project FOR UPDATE;
  IF proj.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF proj.status = 'active' THEN
    RETURN jsonb_build_object('id', proj.id, 'code', proj.code, 'status', proj.status,
      'row_version', proj.row_version, 'already_active', true, 'can_execute', false);
  END IF;
  IF proj.status <> 'draft' THEN
    RAISE EXCEPTION 'project activation: only a draft project is activated (status %)', proj.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF proj.created_by IS NOT NULL AND proj.created_by = actor THEN
    RAISE EXCEPTION 'project activation: creator cannot activate their own project'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_version IS NOT NULL AND proj.row_version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'project activation: stale version % (current %)', p_version, proj.row_version
      USING ERRCODE = 'serialization_failure';
  END IF;
  IF coalesce((st ->> 'enabled')::boolean, false) THEN
    r := public.project_orchestration_readiness(proj.id);
    IF NOT coalesce((r ->> 'ready')::boolean, false) THEN
      RAISE EXCEPTION 'project activation refused; missing: %',
        coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(r -> 'missing') x), '')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  PERFORM set_config('app.project_activation', '1', true);
  UPDATE public.projects
     SET status = 'active', is_active = true, updated_at = now(),
         row_version = row_version + 1
   WHERE id = proj.id RETURNING * INTO proj;
  PERFORM set_config('app.project_activation', '', true);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('project_activate', 'project', proj.id::text, actor,
          jsonb_build_object('code', proj.code, 'status', proj.status,
                             'row_version', proj.row_version, 'can_execute', false),
          btrim(p_reason), 'deliverables', 'api');
  RETURN jsonb_build_object('id', proj.id, 'code', proj.code, 'status', proj.status,
    'is_active', proj.is_active, 'row_version', proj.row_version, 'can_execute', false);
END $$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.project_activate(uuid,text,int) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Initiation package adopts an existing draft project (DOM-08): the
-- decide door below is 12083's, with only the approved branch changed
-- to honour payload.identity.projectId.
CREATE OR REPLACE FUNCTION public.plc22_initiation_decide(
  p_id uuid, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_idempotency text,
  p_quorum_policy uuid DEFAULT NULL, p_quorum_round int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  is_sponsor boolean; is_chair boolean; new_project uuid; portfolio uuid; quorum jsonb;
  policy jsonb; steering_required boolean; links jsonb; follow_ups jsonb;
  quorum_binding jsonb; decision_authority text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_decision NOT IN ('approved','returned','rejected') THEN
    RAISE EXCEPTION 'initiation: bad decision' USING ERRCODE = 'raise_exception'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p.status <> 'in_review' THEN
    RAISE EXCEPTION 'initiation: only an in-review frozen package can be decided' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision = 'approved' AND actor = p.created_by THEN
    RAISE EXCEPTION 'initiation: creator cannot approve their own package' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
    WHERE a.package_id = p.id AND a.user_id = actor AND a.role_code = 'executive_sponsor'
      AND a.is_primary AND a.status = 'active'
      AND (a.valid_from IS NULL OR a.valid_from <= now())
      AND (a.valid_to IS NULL OR a.valid_to > now())) INTO is_sponsor;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p.id;
  is_chair := committee.chair_user_id = actor;
  policy := public.plc22_initiation_policy(p.code);
  links := public.plc22_initiation_validate_links(p.id, p_links);
  follow_ups := public.plc22_initiation_validate_follow_ups(p.id, 'initiation_package', p_follow_ups);
  steering_required := coalesce((p.payload #>> '{governance,steeringRequired}')::boolean, false)
    OR coalesce((p.payload #>> '{steering,required}')::boolean, false)
    OR coalesce(policy #> '{steeringRequiredFor,sizes}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,size}', ''))
    OR coalesce(policy #> '{steeringRequiredFor,risks}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,risk}', ''))
    OR coalesce(policy #> '{steeringRequiredFor,types}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,type}', ''));
  -- Live votes only, cast by each voter on the frozen fingerprint
  -- subject; the local count is a labelled preview, never the verdict.
  quorum := CASE WHEN committee.id IS NULL THEN '{}'::jsonb
    ELSE public.plc22_steering_quorum(committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text)) END;
  -- Decision authority is explicit and never a fallback inside the
  -- committee door. PRINCE2/PMI: the Board authorizes initiation when
  -- policy forms a Steering Committee, and that committee decision
  -- always binds an active quorum policy evaluated live on the quorum
  -- engine. When policy forms no committee, the one accountable
  -- Executive/primary Sponsor authorizes alone: an Executive decision,
  -- named as such, not a committee decision and binding no quorum
  -- policy. Returning the package for rework is neither: it authorizes
  -- nothing, so the Sponsor or chair may return it without a committee
  -- verdict, recorded as return_for_rework.
  IF p_decision = 'returned' THEN
    IF NOT (is_sponsor OR is_chair) THEN
      RAISE EXCEPTION 'initiation: primary Sponsor or Steering chair returns the package for rework'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    decision_authority := 'return_for_rework';
    quorum_binding := jsonb_build_object(
      'source', 'return_for_rework_not_committee_decision',
      'decision_authority', decision_authority,
      'preview', quorum || jsonb_build_object('preview_only', true));
  ELSIF steering_required THEN
    IF committee.id IS NULL OR NOT (is_sponsor OR is_chair) THEN
      RAISE EXCEPTION 'initiation: Steering Committee decision required by stored policy; Sponsor alone cannot bypass it'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    decision_authority := 'steering_committee';
    quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
      'initiation_package', coalesce(p.fingerprint, p.id::text), p_decision,
      p_quorum_policy, policy, quorum, coalesce(p_quorum_round, 1))
      || jsonb_build_object('decision_authority', decision_authority);
  ELSIF is_sponsor THEN
    decision_authority := 'executive_sponsor_no_committee';
    quorum_binding := jsonb_build_object(
      'source', 'executive_decision_no_committee_required_by_policy',
      'decision_authority', decision_authority,
      'preview', quorum || jsonb_build_object('preview_only', true));
  ELSIF is_chair AND committee.id IS NOT NULL THEN
    -- A chair who is not the Executive records only a committee
    -- decision, with its mandatory quorum policy and engine verdict.
    decision_authority := 'steering_committee';
    quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
      'initiation_package', coalesce(p.fingerprint, p.id::text), p_decision,
      p_quorum_policy, policy, quorum, coalesce(p_quorum_round, 1))
      || jsonb_build_object('decision_authority', decision_authority);
  ELSE
    RAISE EXCEPTION 'initiation: primary Sponsor (Executive) or Steering Committee decision required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, quorum_policy_id, pack, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text),
          nullif(quorum_binding ->> 'quorum_policy_id', '')::uuid,
          jsonb_build_object('quorum_policy', quorum_binding,
                             'decision_authority', decision_authority,
                             'version', p.version, 'fingerprint', p.fingerprint),
          p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), coalesce(quorum, '{}'::jsonb),
          links, follow_ups, actor, nullif(p_idempotency, ''));

  IF p_decision = 'approved' THEN
    IF p.project_id IS NULL THEN
      -- DOM-08: adopt an existing draft project named by the payload
      -- (accepted demand / PMO-created) instead of inserting a second.
      new_project := nullif(p.payload #>> '{identity,projectId}', '')::uuid;
      IF new_project IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.projects
                        WHERE id = new_project AND status = 'draft') THEN
          RAISE EXCEPTION 'initiation: adopted project must be an existing draft'
            USING ERRCODE = 'raise_exception'; END IF;
        portfolio := nullif(p.payload #>> '{identity,portfolioId}', '')::uuid;
        IF portfolio IS NOT NULL AND EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = portfolio) THEN
          INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
          VALUES (portfolio, new_project, actor) ON CONFLICT DO NOTHING;
        END IF;
      ELSIF EXISTS (SELECT 1 FROM public.projects WHERE code = p.code) THEN
        RAISE EXCEPTION 'initiation: project code already exists outside this package' USING ERRCODE = 'raise_exception'; END IF;
      IF new_project IS NULL THEN
      INSERT INTO public.projects (code, name_en, name_ar, status, project_type, region_id, created_by)
      VALUES (p.code,
        coalesce(nullif(p.payload #>> '{identity,nameEn}', ''), p.code),
        nullif(p.payload #>> '{identity,nameAr}', ''), 'draft',
        coalesce(nullif(p.payload #>> '{identity,type}', ''), 'delivery'),
        nullif(p.payload #>> '{identity,regionId}', '')::int, actor)
      RETURNING id INTO new_project;
      portfolio := nullif(p.payload #>> '{identity,portfolioId}', '')::uuid;
      IF portfolio IS NOT NULL AND EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = portfolio) THEN
        INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
        VALUES (portfolio, new_project, actor) ON CONFLICT DO NOTHING;
      END IF;
      END IF;
    ELSE
      new_project := p.project_id;
    END IF;
    INSERT INTO public.project_members (project_id, user_id, created_by)
    SELECT DISTINCT new_project, user_id, actor FROM (
      SELECT user_id FROM public.plc22_initiation_assignments WHERE package_id = p.id AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_members m WHERE m.committee_id = committee.id AND m.status = 'active'
    ) s ON CONFLICT (project_id, user_id) DO NOTHING;
    UPDATE public.plc22_steering_committees
       SET project_id = new_project, status = 'formed', formed_at = coalesce(formed_at, now()), updated_at = now()
     WHERE id = committee.id;
    UPDATE public.plc22_initiation_packages
       SET status = 'approved_inactive', project_id = new_project,
           approved_by = actor, approved_at = now(), version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  ELSE
    UPDATE public.plc22_initiation_packages
       SET status = CASE WHEN p_decision = 'returned' THEN 'returned' ELSE 'cancelled' END,
           version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'initiation_decided:' || p_decision, actor,
          jsonb_build_object('package_id', p.id, 'project_id', p.project_id, 'reason', p_reason));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_decide', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  -- Decision/status notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;

-- DOM-08 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['plc22_initiation_decide','project_activate'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['project_activate'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
