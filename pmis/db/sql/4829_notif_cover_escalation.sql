-- 4829_notif_cover_escalation (contract 0.15.4829, U-20 callers, step 3): the escalation also reaches the cover of an unavailable owner, first. Mirror: apps/api/prisma/migrations/4829_notif_cover_escalation/migration.sql (kept identical).
--
-- Today (1008) an unread notice escalates up the owner's manager line (or to a role). When the owner is on leave or inactive, the person they delegated to is not told. Decision (Ahmed
-- via main, 16:01): escalate to BOTH, the cover first and the manager line as now; nobody is dropped. The store is the existing delegations row (the oldest effective user delegation, as
-- holder_cover_of gives): no new table, no new permission key, no role, no widening.
--   notif_cover_escalation(now): for each step of the setting 'notifications.escalation' (same kinds and hours as the tick, first step only), one escalation_notice to the cover of the
--     owner of an unread notice that is older than the step hours, when the owner is unavailable and the cover is in the notice's region scope (wf_user_in_scope). Once per notice and person.
--   notif_escalation_tick is patched in place (pg_get_functiondef) to call it first; the manager-line and role steps are untouched and still run, so the cover is told before them.
CREATE OR REPLACE FUNCTION notif_cover_escalation(p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; st jsonb; n integer := 0; c integer; v_h integer; v_kind text;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.escalation';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'steps') <> 'array' THEN RETURN 0; END IF;
  FOR st IN SELECT x FROM jsonb_array_elements(cfg -> 'steps') x LOOP
    v_kind := st ->> 'kind';
    IF v_kind IS NULL OR v_kind IN ('escalation_notice', 'daily_digest', 'weekly_digest', 'approval_digest') THEN CONTINUE; END IF;
    v_h := CASE WHEN (st ->> 'after_hours') ~ '^[0-9]{1,3}$' THEN (st ->> 'after_hours')::integer END;
    IF v_h IS NULL OR v_h NOT BETWEEN 1 AND 720 THEN CONTINUE; END IF;
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT DISTINCT ON (cv.cover_id, n0.id)
           cv.cover_id, 'in_app', 'escalation_notice', 'Escalated: ' || n0.title,
           'This notice has not been read or acted on for more than ' || v_h::text || ' hours. You get it as the cover of the person it was sent to. Nothing was changed on the record.',
           n0.task_id, n0.link, n0.region_id, n0.module_key
    FROM public.notifications n0
    CROSS JOIN LATERAL public.holder_cover_of(n0.user_id, public.cal_today()) cv
    WHERE n0.kind = v_kind AND n0.read_at IS NULL AND (n0.snoozed_until IS NULL OR n0.snoozed_until <= p_now)
      AND n0.created_at <= p_now - v_h * interval '1 hour'
      AND NOT cv.available AND cv.cover_id IS NOT NULL AND cv.cover_id <> n0.user_id
      AND n0.region_id IS NOT NULL AND public.wf_user_in_scope(cv.cover_id, n0.region_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = cv.cover_id AND nt.kind = 'escalation_notice' AND nt.title = 'Escalated: ' || n0.title
                      AND nt.link IS NOT DISTINCT FROM n0.link AND nt.task_id IS NOT DISTINCT FROM n0.task_id)
    ORDER BY cv.cover_id, n0.id;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE def text; anchor text := E'BEGIN\n  SELECT value INTO cfg FROM public.settings WHERE key = ''notifications.escalation'';';
BEGIN
  ALTER FUNCTION notif_cover_escalation(timestamptz) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION notif_cover_escalation(timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notif_cover_escalation(timestamptz) TO pmis_definer;
  def := pg_get_functiondef('public.notif_escalation_tick(timestamptz)'::regprocedure);
  IF position('notif_cover_escalation' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_escalation_tick: the start anchor was not found'; END IF;
    def := replace(def, anchor, E'BEGIN\n  n := n + public.notif_cover_escalation(p_now);\n  SELECT value INTO cfg FROM public.settings WHERE key = ''notifications.escalation'';');
    EXECUTE def;
  END IF;
END $$;
