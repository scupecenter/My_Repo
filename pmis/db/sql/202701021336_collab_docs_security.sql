-- 9338: collab docs security hardening (follows 4258).
-- Collaborative docs: close three gaps found by the security review of 4258.
-- 1) doc_page_save edit branch: only the creator, a System Admin or a Library editor changes an existing page.
-- 2) doc_comments and doc_editors rows are readable only where the doc page row is readable (the page policy, creator, System Admin or Library viewer, applies to the subquery).
-- 3) doc_presence_list returns the editors only to a caller who can read the doc, and an empty list otherwise.
-- No new table, column or permission key.

DROP POLICY IF EXISTS rls_select ON public.doc_comments;
CREATE POLICY rls_select ON public.doc_comments FOR SELECT TO sham_app, pmis_app
  USING (
  public.app_actor() IS NOT NULL AND EXISTS (SELECT 1 FROM public.doc_pages p WHERE p.id = doc_comments.doc_id));
DROP POLICY IF EXISTS rls_select ON public.doc_editors;
CREATE POLICY rls_select ON public.doc_editors FOR SELECT TO sham_app, pmis_app
  USING (
  public.app_actor() IS NOT NULL AND EXISTS (SELECT 1 FROM public.doc_pages p WHERE p.id = doc_editors.doc_id));

-- Create or save a doc. Changing an existing doc needs the creator, a System Admin or Library edit. A save refuses a stale version (412). Links are checked: the site, the task and the register record must exist.
CREATE OR REPLACE FUNCTION public.doc_page_save(p_id uuid, p_title text, p_site uuid, p_task uuid, p_register_key text, p_record uuid, p_body jsonb, p_body_text text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d public.doc_pages%ROWTYPE;
  v_title text := btrim(coalesce(p_title, ''));
  v_body_text text := coalesce(p_body_text, '');
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF length(v_title) < 1 OR length(v_title) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/title', 'code', 'invalid_length', 'message', 'Write the title in 1 to 120 characters.'))));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'array' OR jsonb_array_length(p_body) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid', 'message', 'The doc body is a list of at most 200 blocks.'))));
  END IF;
  IF length(v_body_text) > 100000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid_length', 'message', 'The doc text is at most 100,000 characters.'))));
  END IF;
  IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'invalid', 'message', 'The site does not exist.'))));
  END IF;
  IF p_task IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_instances WHERE id = p_task) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'invalid', 'message', 'The task does not exist.'))));
  END IF;
  IF p_register_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = p_register_key AND is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/register_key', 'code', 'invalid', 'message', 'The register is not active.'))));
  END IF;
  IF p_record IS NOT NULL AND (p_register_key IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_records WHERE register_key = p_register_key AND entity_id = p_record AND is_current)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/record_id', 'code', 'invalid', 'message', 'The record does not exist.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.doc_pages (title, site_id, task_id, register_key, record_id, body, body_text, created_by)
      VALUES (v_title, p_site, p_task, p_register_key, p_record, p_body, v_body_text, public.app_actor())
      RETURNING * INTO d;
  ELSE
    SELECT * INTO d FROM public.doc_pages WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT (d.created_by = public.app_actor() OR public.app_actor_is_system_admin() OR public.app_has_permission(public.app_actor(), 'library', 'edit'::"PermissionAction")) THEN
      PERFORM public.wf_err('action_forbidden');
    END IF;
    IF p_version IS NOT NULL AND p_version <> d.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The doc changed since you read it. Reload and try again.'));
    END IF;
    UPDATE public.doc_pages
       SET title = v_title, site_id = p_site, task_id = p_task, register_key = p_register_key, record_id = p_record,
           body = p_body, body_text = v_body_text, version = version + 1, updated_at = now()
     WHERE id = p_id RETURNING * INTO d;
  END IF;
  RETURN public.doc_page_json(d);
END $$;

-- The editors list goes only to a caller who can read the doc; anyone else gets an empty list.
CREATE OR REPLACE FUNCTION public.doc_presence_list(p_doc uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.user_id, 'display_name', u.display_name, 'employee_id', u.employee_id, 'since', e.heartbeat_at) ORDER BY u.display_name), '[]'::jsonb)
  FROM public.doc_editors e JOIN public.users u ON u.id = e.user_id
  WHERE e.doc_id = p_doc AND e.heartbeat_at > now() - interval '2 minutes'
    AND public.app_actor() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.doc_pages p WHERE p.id = p_doc
      AND (p.created_by = public.app_actor() OR public.app_actor_is_system_admin() OR public.app_has_permission(public.app_actor(), 'library', 'view'::"PermissionAction")))
$$;

ALTER FUNCTION public.doc_page_save(uuid,text,uuid,uuid,text,uuid,jsonb,text,integer) OWNER TO sham_definer;
ALTER FUNCTION public.doc_presence_list(uuid) OWNER TO sham_definer;
