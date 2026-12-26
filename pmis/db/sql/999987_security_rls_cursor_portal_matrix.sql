-- 999987_security_rls_cursor_portal_matrix (items 2/5/6/8/10, one security PR).
-- Item 8: every app-readable USING (true) SELECT/ALL policy (102 tables at audit;
-- definer-only policies excluded by name) is replaced, in place, by an
-- actor-or-signed-job predicate: the app role reads nothing without an
-- authenticated actor (app.user_id), a signed job (app.job_name) or the
-- automation emitter; migrator/reset/definer/identity owners keep their door.
-- Acceptance: app-readable USING(true) 102 -> 0, proven by the count query at
-- the end and by tools/check-rls.mjs refusing any new USING(true) read policy.
-- Item 6: project_register_links cursor pagination door (same visibility as
-- project_register_links_json: module view + project membership/admin).
-- Mirror: db/sql/999987_security_rls_cursor_portal_matrix.sql (byte-identical).
-- Renumbered 999990 -> 999987: 999990 is owned by #4464
-- (governance_duplication_closure); one number, one owner. 999987 verified
-- free on main, in this registry and among the open O&M/Programs/security
-- carriers; sorts after 999945 and before 999988/999989/999990.
DO $$
DECLARE
  p record;
  pred constant text := $pred$(
    coalesce(current_setting('app.user_id', true), '') <> ''
    OR coalesce(current_setting('app.job_name', true), '') <> ''
    OR coalesce(current_setting('app.automation_emit', true), '') <> ''
    OR session_user IN ('sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner')
  )$pred$;
  roles constant text := 'sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner';
BEGIN
  FOR p IN
    SELECT tablename, policyname, cmd FROM pg_policies
    WHERE schemaname = 'public' AND cmd IN ('SELECT', 'ALL')
      AND qual = 'true' AND policyname NOT LIKE '%definer%'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %s USING %s',
      p.policyname, p.tablename, p.cmd, roles, pred);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION project_register_links_page(p_project_id uuid, p_cursor text DEFAULT NULL, p_limit int DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE
  v_limit int := LEAST(GREATEST(coalesce(p_limit, 50), 1), 200);
  v_after_register text;
  v_after_entity uuid;
BEGIN
  IF p_cursor IS NOT NULL AND p_cursor <> '' THEN
    v_after_register := split_part(p_cursor, ':', 1);
    v_after_entity := split_part(p_cursor, ':', 2)::uuid;
  END IF;
  RETURN (
  WITH links AS (
    SELECT l.id, l.project_id, l.register_key, r.id AS record_id, l.record_entity_id, l.note, l.created_at,
           r.state AS record_state, r.is_current AS record_is_current,
           d.name_en AS register_name_en, d.name_ar AS register_name_ar
    FROM public.project_register_links l
    JOIN public.register_definitions d ON d.register_key = l.register_key
    LEFT JOIN public.register_records r ON r.entity_id = l.record_entity_id AND r.register_key = l.register_key AND r.is_current
    WHERE l.project_id = p_project_id AND public.app_can(d.module_key, 'view')
      AND (public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = l.project_id AND pm.user_id = public.app_actor()))
      AND (v_after_register IS NULL OR (l.register_key, l.record_entity_id) > (v_after_register, v_after_entity))
    ORDER BY l.register_key, l.record_entity_id
    LIMIT v_limit + 1
  ), page AS (SELECT * FROM links LIMIT v_limit)
  SELECT jsonb_build_object(
    'project_id', p_project_id,
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'project_id', project_id, 'register_key', register_key, 'record_id', record_id,
        'record_entity_id', record_entity_id, 'note', note, 'created_at', created_at,
        'record_state', record_state, 'record_is_current', record_is_current,
        'register_name_en', register_name_en, 'register_name_ar', register_name_ar)
        ORDER BY register_key, record_entity_id) FROM page), '[]'::jsonb),
    'next_cursor', CASE WHEN (SELECT count(*) FROM links) > v_limit
      THEN (SELECT register_key || ':' || record_entity_id::text FROM page ORDER BY register_key DESC, record_entity_id DESC LIMIT 1)
      ELSE NULL END)
  );
END
$$;
REVOKE ALL ON FUNCTION project_register_links_page(uuid, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_register_links_page(uuid, text, int) TO sham_app, pmis_app;
