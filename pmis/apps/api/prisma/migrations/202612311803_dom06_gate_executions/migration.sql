-- DOM-06: the manual kill/hold execution list returned 500.
-- pmo_gate_executions_json (202612310605) selected q.id, but
-- pmo_gate_execution_queue has no id column; its key is decision_id.
-- The list also carried no subject name/code, and the kill-escalation
-- notification passed no link argument (the path sat only in body text).

CREATE OR REPLACE FUNCTION public.pmo_gate_executions_json(p_state text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.decision_id, 'decision_id', q.decision_id, 'subject_kind', q.subject_kind,
      'subject_id', q.subject_id,
      'subject_code', CASE WHEN q.subject_kind = 'project' THEN pr.code ELSE st.site_code END,
      'subject_name_en', CASE WHEN q.subject_kind = 'project' THEN pr.name_en ELSE st.name END,
      'subject_name_ar', CASE WHEN q.subject_kind = 'project' THEN pr.name_ar ELSE st.name_ar END,
      'requested_action', q.requested_action,
      'state', q.state, 'requested_by', q.requested_by,
      'requested_at', q.requested_at, 'gate_key', d.gate_key,
      'decision', d.decision, 'note', d.note, 'evidence', d.evidence)
      ORDER BY q.requested_at)
    FROM public.pmo_gate_execution_queue q
    LEFT JOIN public.pmo_stage_gate_decisions d ON d.id = q.decision_id
    LEFT JOIN public.projects pr ON q.subject_kind = 'project' AND pr.id = q.subject_id
    LEFT JOIN public.sites st ON q.subject_kind = 'site' AND st.id = q.subject_id
    WHERE p_state IS NULL OR q.state = p_state), '[]'::jsonb));
END $$;

-- Kill-escalation notification: pass the deep link as notify_emit's link
-- argument. The function body is patched in place so every other behaviour
-- of pmo_gate_decision_notify stays exactly as merged.
DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.pmo_gate_decision_notify(uuid)'::regprocedure) INTO def;
  patched := replace(def,
    $old$        NULL, NULL, NULL, 'pmo', 'none', NULL);$old$,
    $new$        '/pmo/gates?kind=' || r.subject_kind || '&id=' || r.subject_id::text,
        NULL, NULL, 'pmo', 'none', NULL);$new$);
  IF patched = def THEN
    RAISE EXCEPTION 'DOM-06: kill-escalation notify_emit call not found to patch';
  END IF;
  EXECUTE patched;
END $$;

-- DOM-06 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_gate_executions_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_gate_executions_json'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
