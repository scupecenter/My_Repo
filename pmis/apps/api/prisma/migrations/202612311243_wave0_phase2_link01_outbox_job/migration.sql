-- Wave 0 LINK-01: the signed automation_event_bus job drains the outbox
-- (jobs.service automationEventBusTick), and automation_outbox_drain
-- already accepts both signed job names, but the doors it reaches --
-- automation_flows_pending (and the per-rule automation_flow_pending
-- it calls), automation_flow_fire and the notify door fire calls -- still accept only automation_flows, so an event-bus
-- tick that reaches a rule fails with insufficient_privilege and the
-- job_runs row lands failed. Accept exactly the two signed job names
-- in those four guards; every other job name, a missing context and a
-- non-admin actor are still refused, and the event-intake branch
-- (app.automation_emit) and the System Admin branch are unchanged.
--
-- Each door is rewritten in place from its live definition
-- (pg_get_functiondef) with one strict anchor replacement: the
-- migration fails closed when the expected guard is not found exactly
-- once, so a drifted body can never be silently half-patched. The
-- transform is idempotent: a body that already accepts both names is
-- left untouched. No table, policy or grant changes; CREATE OR
-- REPLACE keeps the existing owner and privileges, and they are
-- re-asserted below for the doors this migration touches.
DO $link01$
DECLARE
  item record;
  def text;
  hits integer;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('public.automation_flows_pending(date)',
       'IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''automation_flows'' AND NOT public.app_user_is_system_admin(public.app_actor()) THEN',
       'IF coalesce(public.app_ctx_get(''job_name''), '''') NOT IN (''automation_flows'', ''automation_event_bus'') AND NOT public.app_user_is_system_admin(public.app_actor()) THEN'),
      ('public.automation_flow_fire(uuid,text,text,jsonb)',
       E'IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''automation_flows''\n     AND coalesce(current_setting(''app.automation_emit'', true), '''') <> ''1''',
       E'IF coalesce(public.app_ctx_get(''job_name''), '''') NOT IN (''automation_flows'', ''automation_event_bus'')\n     AND coalesce(current_setting(''app.automation_emit'', true), '''') <> ''1'''),
      ('public.automation_flow_notify(uuid,text,text,integer,jsonb,jsonb,text,text,jsonb,uuid,jsonb,text)',
       E'IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''automation_flows''\n     AND coalesce(current_setting(''app.automation_emit'', true), '''') <> ''1''',
       E'IF coalesce(public.app_ctx_get(''job_name''), '''') NOT IN (''automation_flows'', ''automation_event_bus'')\n     AND coalesce(current_setting(''app.automation_emit'', true), '''') <> ''1'''),
      ('public.automation_flow_pending(uuid,date,boolean)',
       'IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''automation_flows'' THEN PERFORM public.calc_require_admin(''admin.settings'', false); END IF;',
       'IF coalesce(public.app_ctx_get(''job_name''), '''') NOT IN (''automation_flows'', ''automation_event_bus'') THEN PERFORM public.calc_require_admin(''admin.settings'', false); END IF;')
    ) AS t(sig, anchor, replacement)
  LOOP
    IF to_regprocedure(item.sig) IS NULL THEN
      RAISE EXCEPTION 'LINK-01: % does not exist; refusing to guess its guard', item.sig
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    def := pg_get_functiondef(item.sig::regprocedure);
    IF position(item.replacement IN def) > 0 THEN
      CONTINUE;
    END IF;
    hits := (length(def) - length(replace(def, item.anchor, ''))) / length(item.anchor);
    IF hits <> 1 THEN
      RAISE EXCEPTION 'LINK-01: % guard anchor found % times, expected exactly 1', item.sig, hits
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    EXECUTE replace(def, item.anchor, item.replacement);
    def := pg_get_functiondef(item.sig::regprocedure);
    IF position(item.replacement IN def) = 0
       OR position('IS DISTINCT FROM ''automation_flows''' IN def) > 0 THEN
      RAISE EXCEPTION 'LINK-01: % guard was not widened as expected', item.sig
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END LOOP;
END
$link01$;

-- Re-assert the door posture (owner sham_definer when present, no
-- PUBLIC execute, sham_app execute for the signed-job callers).
DO $link01_grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'automation_flows_pending(date)',
    'automation_flow_pending(uuid,date,boolean)',
    'automation_flow_fire(uuid,text,text,jsonb)',
    'automation_flow_notify(uuid,text,text,integer,jsonb,jsonb,text,text,jsonb,uuid,jsonb,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END
$link01_grants$;
