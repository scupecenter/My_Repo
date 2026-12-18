-- 9182_collaboration_rls (review items P-H5, P-M13, P-L12, V2-1): close the 8060 collaboration tables and tighten four doors.
--
-- WHY. The 11 tables of 8060 had no row-level security and no REVOKE for pmis_app: app_grants.sql re-runs a blanket GRANT
-- on every deploy, so the app role could read and write every chat message, canvas and agent proposal directly. Three
-- doors were also too open: any user could read or write video comments on any media_ref (P-M13), agent_list gave every
-- user the agent instructions and agent_proposal_create took a proposal from anyone (P-L12).
--
-- WHAT THIS CHANGES for a person.
--   1. Row-level security is enabled and forced on the 11 tables. The channel tables carry channel-membership policies
--      for the app role (a message, member list or call is visible only to a member of its channel or a System Admin; a
--      public channel is listed to everyone). The other tables get no app-role policy: they are closed.
--      The door owner pmis_definer is BYPASSRLS and has its own policy; every door keeps working unchanged.
--   2. app_grants.sql repeats REVOKE ALL on the 11 tables from pmis_app (all access is through the doors).
--   3. video_comment_list / video_comment_save: media_ref must be the id of a stored document file whose site region the
--      caller may read (collab_media_visible), else not_found. A link or a made-up reference is refused.
--   4. agent_list: the agent instructions and the proposals are shown to a System Admin only. agent_proposal_create: System
--      Admin only, like agent_save (agents are proposal-only; the decision stays with a human).
-- Additive and safe to repeat. Mirror: db/sql/9182_collaboration_rls.sql (kept identical to prisma/migrations/9182_collaboration_rls/migration.sql).

-- The video of a comment is a stored file the caller may see: media_ref is the id of a document file, and the caller needs the
-- documents region right for the site of its slot. Anything else answers not_found, so a guess learns nothing.
CREATE OR REPLACE FUNCTION public.collab_media_visible(p_media_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rid integer;
BEGIN
  IF p_media_ref IS NULL OR btrim(p_media_ref) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  SELECT ds.region_id INTO rid FROM public.document_files f JOIN public.document_slots ds ON ds.id = f.slot_id
   WHERE f.id = btrim(p_media_ref)::uuid AND f.withdrawn_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.app_actor_is_system_admin() OR public.app_region_read(false, rid);
END $$;

-- Membership of a channel (or System Admin): the one test the channel policies and doors share.
CREATE OR REPLACE FUNCTION public.collab_is_member(p_channel uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_system_admin()
      OR EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_channel AND m.user_id = public.app_actor())
$$;

CREATE OR REPLACE FUNCTION public.video_comment_list(p_media_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_require('video_comments');
  IF NOT public.collab_media_visible(p_media_ref) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'media_ref', v.media_ref, 'timestamp_ms', v.timestamp_ms, 'pin_x', v.pin_x, 'pin_y', v.pin_y,
      'body', v.body, 'author_id', v.author_id, 'parent_id', v.parent_id, 'resolved', v.resolved,
      'created_at', v.created_at) ORDER BY v.timestamp_ms, v.created_at), '[]'::jsonb)
    FROM public.video_comments v WHERE v.media_ref = btrim(p_media_ref)));
END $$;

CREATE OR REPLACE FUNCTION public.video_comment_save(p_media_ref text, p_timestamp_ms integer, p_pin_x numeric,
  p_pin_y numeric, p_body text, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); vid uuid;
BEGIN
  PERFORM public.collab_require('video_comments');
  IF NOT public.collab_media_visible(p_media_ref) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.video_comments v WHERE v.id = p_parent AND v.media_ref = p_media_ref)
    THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The parent comment is not on this video.')); END IF;
  INSERT INTO public.video_comments (media_ref, timestamp_ms, pin_x, pin_y, body, author_id, parent_id)
  VALUES (btrim(p_media_ref), p_timestamp_ms, p_pin_x, p_pin_y, btrim(p_body), me, p_parent) RETURNING id INTO vid;
  RETURN jsonb_build_object('id', vid, 'media_ref', btrim(p_media_ref), 'timestamp_ms', p_timestamp_ms,
    'pin_x', p_pin_x, 'pin_y', p_pin_y, 'body', btrim(p_body), 'resolved', false);
END $$;

CREATE OR REPLACE FUNCTION public.agent_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_actor();
  RETURN jsonb_build_object(
    'enabled', public.collab_enabled('autonomous_agents'),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'description', a.description, 'trigger_kind', a.trigger_kind,
      'schedule', a.schedule, 'instructions', CASE WHEN public.app_actor_is_system_admin() THEN a.instructions ELSE NULL END, 'enabled', a.enabled, 'version', a.version)
      ORDER BY a.name), '[]'::jsonb) FROM public.agent_definitions a),
    'proposals', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'agent_id', p.agent_id, 'title', p.title, 'action', p.action, 'rationale', p.rationale,
      'status', p.status, 'decided_by', p.decided_by, 'decided_at', p.decided_at) ORDER BY p.created_at DESC), '[]'::jsonb)
      FROM public.agent_proposals p WHERE public.app_actor_is_system_admin()));
END $$;

CREATE OR REPLACE FUNCTION public.agent_proposal_create(p_agent uuid, p_title text, p_action jsonb, p_rationale text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.agent_definitions%ROWTYPE; pid uuid;
BEGIN
  PERFORM public.collab_actor();
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  PERFORM public.collab_require('autonomous_agents');
  SELECT * INTO cur FROM public.agent_definitions WHERE id = p_agent;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT cur.enabled THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This agent is disabled.')); END IF;
  INSERT INTO public.agent_proposals (agent_id, title, action, rationale)
  VALUES (p_agent, btrim(p_title), coalesce(p_action, '{}'::jsonb), coalesce(p_rationale, '')) RETURNING id INTO pid;
  PERFORM public.log_audit_write('agent_proposal_create', 'agent_proposal', pid::text, NULL,
    jsonb_build_object('agent_id', p_agent, 'title', p_title, 'status', 'pending'), 'proposal only; awaiting human decision');
  RETURN jsonb_build_object('id', pid, 'agent_id', p_agent, 'title', btrim(p_title), 'status', 'pending');
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collaboration_settings','canvas_documents','canvas_members','gallery_templates','chat_channels','chat_channel_members','chat_channel_messages','call_sessions','video_comments','agent_definitions','agent_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS rls_channel_read ON public.chat_channels;
CREATE POLICY rls_channel_read ON public.chat_channels FOR SELECT
  USING (visibility = 'public' OR public.collab_is_member(id));
DROP POLICY IF EXISTS rls_channel_member_read ON public.chat_channel_members;
CREATE POLICY rls_channel_member_read ON public.chat_channel_members FOR SELECT
  USING (user_id = public.app_actor() OR public.collab_is_member(channel_id));
DROP POLICY IF EXISTS rls_channel_message_read ON public.chat_channel_messages;
CREATE POLICY rls_channel_message_read ON public.chat_channel_messages FOR SELECT
  USING (public.collab_is_member(channel_id));
DROP POLICY IF EXISTS rls_call_read ON public.call_sessions;
CREATE POLICY rls_call_read ON public.call_sessions FOR SELECT
  USING (public.collab_is_member(channel_id));

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['collab_media_visible(text)','collab_is_member(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset (V2-1, fixes the 8060 gap): the collaboration tables are team records and configuration, KEEP. data_reset_plan() is patched in
-- place and idempotently (anchor as in 9152). The reset owner (BYPASSRLS) needs SELECT and UPDATE on them; nobody else gains anything.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
  IF position('''collaboration_settings''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''collaboration_settings''');
  END IF;
  IF position('''canvas_documents''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''canvas_documents''');
  END IF;
  IF position('''canvas_members''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''canvas_members''');
  END IF;
  IF position('''gallery_templates''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''gallery_templates''');
  END IF;
  IF position('''chat_channels''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''chat_channels''');
  END IF;
  IF position('''chat_channel_members''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''chat_channel_members''');
  END IF;
  IF position('''chat_channel_messages''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''chat_channel_messages''');
  END IF;
  IF position('''call_sessions''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''call_sessions''');
  END IF;
  IF position('''video_comments''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''video_comments''');
  END IF;
  IF position('''agent_definitions''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''agent_definitions''');
  END IF;
  IF position('''agent_proposals''' IN def) = 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''agent_proposals''');
  END IF;
  EXECUTE def;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collaboration_settings', 'canvas_documents', 'canvas_members', 'gallery_templates', 'chat_channels', 'chat_channel_members', 'chat_channel_messages', 'call_sessions', 'video_comments', 'agent_definitions', 'agent_proposals'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;
