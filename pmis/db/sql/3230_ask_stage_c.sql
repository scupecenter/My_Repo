-- N-140 "Ask" stage C (contract 0.15.3230): the anomaly digest. The scheduled alert-rules engine's results of the
-- last days, grouped per rule title for the asking user only, read from the caller's own notifications (the per-user
-- record the daily job already writes; alert_rule_fires stays the job's journal). Fixed phrasing renders the rows;
-- nothing is estimated and no model is involved. Read-only, no table, no grant, no permission key.

CREATE OR REPLACE FUNCTION public.ask_alert_digest(p_days integer DEFAULT 7) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('days', greatest(1, least(coalesce(p_days, 7), 90)), 'total', 0, 'items', '[]'::jsonb);
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'days', greatest(1, least(coalesce(p_days, 7), 90)),
      'total', coalesce(sum(s.c), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object('title', s.title, 'fires', s.c, 'last_fired_at', s.last_at, 'link', s.link) ORDER BY s.last_at DESC), '[]'::jsonb))
    FROM (
      SELECT n.title, n.link, count(*) AS c, max(n.created_at) AS last_at
      FROM public.notifications n
      WHERE n.user_id = v_actor AND n.kind = 'alert_rule'
        AND n.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)))
      GROUP BY n.title, n.link
      ORDER BY last_at DESC
      LIMIT 20
    ) s);
END $$;

-- Door block (the 0072/0148 pattern): owned by pmis_definer, PUBLIC revoked, EXECUTE for pmis_definer, and for pmis_app as the API door.
ALTER FUNCTION public.ask_alert_digest(integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_alert_digest(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_alert_digest(integer) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_alert_digest(integer) TO pmis_app;
