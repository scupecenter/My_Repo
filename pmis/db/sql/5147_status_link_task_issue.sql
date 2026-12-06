-- 5147 LNK-28 follow-up: the status.site_link switch (5146) now covers the task and issue links too.
--
-- 5146 added x_status_link_gate(site, task, issue, region) but the two doors passed NULL for the task and the issue, so while the switch was off a
-- task or issue link was still accepted. This patches the two calls in place (anchored on the 5146 text, idempotent, from pg_get_functiondef) to pass
-- p_task and p_issue. No table, column, setting, permission key or grant is added; the setting stays off by default.
-- While off, a site, task or issue on POST /status-updates or PATCH /status-updates/{id} is refused 403 action_forbidden; clearing links stays allowed.
DO $$
DECLARE v text; n text;
BEGIN
  v := pg_get_functiondef('public.x_status_post(text,integer,text,text,text,uuid,uuid,uuid)'::regprocedure);
  IF position('x_status_link_gate(p_site, NULL, NULL,' IN v) > 0 THEN
    n := replace(v, 'x_status_link_gate(p_site, NULL, NULL,', 'x_status_link_gate(p_site, p_task, p_issue,');
    EXECUTE n;
  ELSIF position('x_status_link_gate(p_site, p_task, p_issue,' IN v) = 0 THEN
    RAISE EXCEPTION 'x_status_post: gate call not found (5146 missing?)';
  END IF;
  v := pg_get_functiondef('public.x_status_edit(uuid,integer,text,text,boolean,uuid,uuid,uuid)'::regprocedure);
  IF position('x_status_link_gate(p_site, NULL, NULL,' IN v) > 0 THEN
    n := replace(v, 'x_status_link_gate(p_site, NULL, NULL,', 'x_status_link_gate(p_site, p_task, p_issue,');
    EXECUTE n;
  ELSIF position('x_status_link_gate(p_site, p_task, p_issue,' IN v) = 0 THEN
    RAISE EXCEPTION 'x_status_edit: gate call not found (5146 missing?)';
  END IF;
END $$;
