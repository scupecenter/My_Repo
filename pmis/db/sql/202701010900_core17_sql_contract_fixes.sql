-- 202701010900_core17_sql_contract_fixes (CORE-17): the live API/SQL
-- contract gate and plpgsql_check on the fresh database found real faults
-- behind the checker's false positives; this migration fixes the faults,
-- never the gate. (1) integration_links is a closed door table (RLS, no
-- policy) yet the ERP health job updated it directly as sham_app, so the
-- health snapshot silently updated 0 rows: a definer door now stores it,
-- gated on the signed integration_health job context (or a system admin).
-- (2) entity_ref's untyped record and (3) the plc22 steering-decide core's
-- untyped gate record, both rightly rejected by plpgsql_check, are
-- scalarised/typed with identical behaviour. The remaining plpgsql_check
-- faults are fixed in 202612312102_core17_plpgsql_fixes.
-- Mirror: db/sql/202701010900_core17_sql_contract_fixes.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- (1) Health snapshot door for the closed integration_links table.
CREATE OR REPLACE FUNCTION public.integration_link_health_store(p_link uuid, p_health jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.arc19_caller_check('integration_link_health_store');
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_health'
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'integration_link_health_store: integration_health job or system admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_health IS NULL OR jsonb_typeof(p_health) <> 'object' THEN
    RAISE EXCEPTION 'integration_link_health_store: health snapshot must be an object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.integration_links SET health = p_health, updated_at = now() WHERE id = p_link;
  RETURN FOUND;
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.integration_link_health_store(uuid, jsonb) OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.integration_link_health_store(uuid, jsonb) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO sham_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO pmis_app';
  END IF;
END $$;

-- (2) entity_ref read its dynamic row into an untyped record; scalarise it
-- with identical behaviour (plpgsql_check: record "r" is not assigned yet).
CREATE OR REPLACE FUNCTION public.entity_ref(p_kind text, p_id uuid) RETURNS TABLE (kind text, id uuid, label text, state text, site_id uuid, region_id integer, href text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; sql text; v_label text; v_state text; v_site_id text; v_region_id integer; v_rows integer;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  sql := format('SELECT (%s)::text AS label, (%s)::text AS state, (%s)::text AS site_id, (%s)::int AS region_id FROM public.%I t WHERE t.%I = $1%s LIMIT 1',
    k.label_expr, coalesce(k.state_expr, 'NULL::text'), coalesce(k.site_expr, 'NULL::text'), coalesce(k.region_expr, 'NULL::int'),
    k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''));
  EXECUTE sql INTO v_label, v_state, v_site_id, v_region_id USING p_id;
  -- EXECUTE does not set FOUND: test the row count it leaves behind.
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN; END IF;
  kind := k.kind; id := p_id; label := v_label; state := v_state; site_id := v_site_id::uuid; region_id := v_region_id;
  href := CASE WHEN k.href_template IS NULL THEN NULL ELSE replace(replace(k.href_template, '{id}', p_id::text), '{site_id}', coalesce(v_site_id, '')) END;
  RETURN NEXT;
END $$;

-- (3) The plc22 steering-decide core, restated explicitly with its gate
-- row typed (the table sorted after its original carrier, so the first
-- definition used an untyped record that plpgsql_check rightly rejects).
CREATE OR REPLACE FUNCTION public.plc22_initiation_steering_decide_arc19_core(
  p_id uuid, p_kind text, p_subject_ref text, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_pack jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  quorum jsonb; mt public.plc22_steering_meetings; gate public.pmo_stage_gate_decisions%ROWTYPE; gate_id uuid; -- pmo_stage_gate_decisions (9795) sorts after 12083 lexically; record avoids a creation-time type lookup, and gate_id stays NULL when no gate decision is referenced (an unassigned record field would raise 55000)
  present_seats int; policy jsonb; links jsonb; follow_ups jsonb;
  quorum_binding jsonb; checked_tolerance jsonb; escalation_event jsonb;
BEGIN
  PERFORM public.arc19_caller_check('plc22_initiation_steering_decide');
  IF p_kind NOT IN ('business_case','charter','stage_gate','exception','closure','benefits','steering') THEN
    RAISE EXCEPTION 'initiation: bad steering decision kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision NOT IN ('approved','rejected','vetoed') THEN
    RAISE EXCEPTION 'initiation: bad steering decision' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision subject and reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p_id;
  IF p IS NULL OR committee IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF committee.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  IF committee.chair_user_id <> actor AND NOT EXISTS (
      SELECT 1 FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id
        AND a.user_id = actor AND a.role_code = 'executive_sponsor' AND a.is_primary AND a.status = 'active') THEN
    RAISE EXCEPTION 'initiation: chair or primary Sponsor records the Board decision' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Decision pack: frozen version/fingerprint plus evidence, Business Case
  -- and Charter links, reason and follow-ups. Minutes alone decide nothing.
  IF coalesce(p_pack ->> 'fingerprint', '') <> coalesce(p.fingerprint, '')
     OR coalesce((p_pack ->> 'version')::int, -1) <> p.version THEN
    RAISE EXCEPTION 'initiation: decision pack must pin the current package version and fingerprint'
      USING ERRCODE = 'raise_exception'; END IF;
  policy := public.plc22_initiation_policy(p.code);
  links := public.plc22_initiation_validate_links(p.id, p_links);
  follow_ups := public.plc22_initiation_validate_follow_ups(p.id, p_kind, p_follow_ups);
  -- Live votes, cast by each voter; the recorder cannot fabricate them.
  -- The local count is a labelled preview only: the sole verdict is the
  -- quorum-policy evaluation below, so no local quorum/majority/veto
  -- calculation gates this decision before or beside the engine.
  quorum := public.plc22_steering_quorum(committee.id, p_kind, btrim(p_subject_ref));
  IF nullif(p_pack ->> 'meetingId', '') IS NOT NULL THEN
    SELECT * INTO mt FROM public.plc22_steering_meetings
     WHERE id = (p_pack ->> 'meetingId')::uuid AND committee_id = committee.id;
    IF mt IS NULL OR mt.status <> 'held' THEN
      RAISE EXCEPTION 'initiation: decision meeting must be a held committee meeting' USING ERRCODE = 'raise_exception'; END IF;
    SELECT count(DISTINCT at.seat_user_id) INTO present_seats
      FROM public.plc22_steering_attendance at
      JOIN public.plc22_steering_members m ON m.committee_id = committee.id
       AND m.user_id = at.seat_user_id AND m.voting AND m.status = 'active'
       AND NOT m.conflict_declared
       AND NOT public.plc22_steering_non_voting(p.id, m.user_id)
       AND NOT public.plc22_steering_non_voting(p.id, at.user_id)
       AND (at.user_id = m.user_id OR at.user_id = m.deputy_user_id)
       AND (m.valid_from IS NULL OR m.valid_from <= mt.scheduled_at)
       AND (m.valid_to IS NULL OR m.valid_to > mt.scheduled_at)
     WHERE at.meeting_id = mt.id AND at.present AND NOT at.conflict_declared;
    -- Attendance is a presence record, not a second quorum calculator:
    -- counted meeting votes need their voter present (checked next) and
    -- the engine evaluation alone decides whether quorum is met.
    IF present_seats = 0 THEN
      RAISE EXCEPTION 'initiation: decision meeting has no present voting seat' USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM public.plc22_steering_votes v
                WHERE v.committee_id = committee.id AND v.kind = p_kind
                  AND v.subject_ref = btrim(p_subject_ref) AND v.vote <> 'recused'
                  AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_attendance at
                                   WHERE at.meeting_id = mt.id
                                     AND at.seat_user_id = v.on_behalf_of
                                     AND at.user_id = v.voter_id
                                     AND at.present AND NOT at.conflict_declared)) THEN
      RAISE EXCEPTION 'initiation: counted meeting votes need the voter present for that seat'
        USING ERRCODE = 'raise_exception'; END IF;
  END IF;
  -- Stage-gate decisions must reference the live gate decision for this
  -- project; any gate reference on another kind is also read live.
  IF p_kind = 'stage_gate' AND nullif(p_pack ->> 'gateDecisionId', '') IS NULL THEN
    RAISE EXCEPTION 'initiation: stage_gate decision must reference the live gate decision'
      USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(p_pack ->> 'gateDecisionId', '') IS NOT NULL THEN
    SELECT * INTO gate FROM public.pmo_stage_gate_decisions
     WHERE id = (p_pack ->> 'gateDecisionId')::uuid;
    IF gate IS NULL OR gate.subject_kind <> 'project' OR gate.subject_id IS DISTINCT FROM p.project_id THEN
      RAISE EXCEPTION 'initiation: gate decision does not belong to this project' USING ERRCODE = 'raise_exception'; END IF;
    IF (gate.decision = 'go' AND p_decision <> 'approved')
       OR (gate.decision IN ('kill','hold','recycle') AND p_decision <> 'rejected') THEN
      RAISE EXCEPTION 'initiation: steering decision must match the live gate decision' USING ERRCODE = 'raise_exception'; END IF;
    gate_id := gate.id;
    p_pack := p_pack || jsonb_build_object('gate', public.pmo_stage_gate_decision_json(gate));
  END IF;
  -- Tolerance exception: matched limit, live forecast owner record, and a
  -- prior escalation record by its actor before commitment. A commitment
  -- already made is never retro-approved here. This is checked before the
  -- quorum-policy evaluation, so a late exception is refused for that
  -- reason even when no votes were cast for it.
  IF p_kind = 'exception' THEN
    -- The escalation was recorded earlier by its own authorized actor
    -- (for example the Project Manager); the chair/primary Sponsor who
    -- records this decision need not be that actor. The pack must name
    -- the recorded escalating actor and time exactly.
    checked_tolerance := public.plc22_initiation_exception_check(p.id, p_pack, actor, false);
    SELECT e.payload INTO escalation_event FROM public.plc22_events e
     WHERE e.item_code = 'INIT-08' AND e.event = 'exception_escalated'
       AND e.payload ->> 'package_id' = p.id::text
       AND e.payload ->> 'subject_ref' = btrim(p_subject_ref)
       AND e.actor_id = (checked_tolerance #>> '{escalation,byUserId}')::uuid
       AND e.payload ->> 'escalated_by' = checked_tolerance #>> '{escalation,byUserId}'
       AND (e.payload ->> 'escalated_at')::timestamptz
             = (checked_tolerance #>> '{escalation,at}')::timestamptz
       AND e.created_at < (checked_tolerance ->> 'commitmentAt')::timestamptz
       AND e.payload #>> '{tolerance,forecastRecordId}'
             = checked_tolerance ->> 'forecastRecordId'
       AND e.payload #>> '{tolerance,metric}' = checked_tolerance ->> 'metric'
       AND e.payload #>> '{tolerance,level}' = checked_tolerance ->> 'level'
       AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = e.actor_id
                    AND u.status::text = 'active' AND u.deleted_at IS NULL)
       AND (EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                     WHERE a.package_id = p.id AND a.user_id = e.actor_id
                       AND a.status = 'active')
            OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                        JOIN public.plc22_steering_members m ON m.committee_id = c.id
                       WHERE c.package_id = p.id AND m.user_id = e.actor_id
                         AND m.status = 'active')
            OR (p.project_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM public.project_members pm
                   WHERE pm.project_id = p.project_id AND pm.user_id = e.actor_id)))
     ORDER BY e.created_at DESC LIMIT 1;
    IF escalation_event IS NULL THEN
      RAISE EXCEPTION 'initiation: exception needs a prior escalation record by an authorized actor before commitment'
        USING ERRCODE = 'raise_exception'; END IF;
    p_pack := jsonb_set(p_pack, '{tolerance}',
      checked_tolerance || jsonb_build_object('escalation_record', escalation_event));
  ELSIF p_pack ? 'tolerance' THEN
    RAISE EXCEPTION 'initiation: tolerance pack belongs only to an exception decision'
      USING ERRCODE = 'raise_exception';
  END IF;
  -- Every committee decision binds a named active quorum policy or the
  -- stored active default, evaluated live on the quorum engine; neither
  -- named nor default is refused, with no snapshot fallback. The engine
  -- state is the sole quorum/majority/veto verdict for the decision.
  quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
    p_kind, btrim(p_subject_ref), p_decision,
    nullif(p_pack ->> 'quorumPolicyId', '')::uuid, policy, quorum,
    coalesce((p_pack ->> 'quorumRound')::int, 1));
  p_pack := p_pack || jsonb_build_object('quorum_policy', quorum_binding,
    'quorum_evaluation', quorum_binding -> 'evaluation');
  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, meeting_id, gate_decision_id,
     quorum_policy_id, pack, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, p_kind, btrim(p_subject_ref), mt.id, gate_id,
          nullif(quorum_binding ->> 'quorum_policy_id', '')::uuid,
          coalesce(p_pack, '{}'::jsonb), p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), quorum,
          links, follow_ups, actor, nullif(p_idempotency, ''));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_decide', 'steering_committee', committee.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  -- Decision notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;
