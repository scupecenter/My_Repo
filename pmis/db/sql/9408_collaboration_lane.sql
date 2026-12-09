-- 9408_collaboration_lane (FT-35, FT-36, FT-37, FT-40, FT-41, FT-44): collaboration, canvas, gallery, chat, video comments, proposal-only agents.
-- Mirror: db/sql/9408_collaboration_lane.sql (kept identical).
--
-- WHAT THIS ADDS:
--   1. collaboration_settings: admin switches. Internal features (canvas, gallery, chat channels, video comments)
--      default ON; anything external or AI (voice/video calls, autonomous agents) defaults OFF and stays off
--      until a system admin enables it here with a reason. Every change is audited.
--   2. FT-36 mind maps + FT-37 whiteboards: one canvas_documents model (kind mind_map | whiteboard) holding a
--      validated JSON document (nodes/edges for a mind map, shapes/stickies/connectors for a whiteboard),
--      private by default, shareable with named members (viewer | editor), optimistic versioning, audited writes.
--   3. FT-40 template gallery: gallery_templates (register | document | board starters) with category, tags,
--      draft/published state; instantiating returns a copy of the payload for the caller to adapt and is audited
--      with a use counter. Only published templates are visible to non-owners.
--   4. FT-41 chat channels + calls: chat_channels (public | private), members, threaded messages; call_sessions
--      records a call request against a channel and is REFUSED while the calls switch is off (no external
--      provider is contacted by this code; an admin enables calls and supplies the provider/join URL).
--   5. FT-44 video comments: timestamped, frame-pinned (x/y 0..1) threaded comments per media reference,
--      resolvable, audited.
--   6. FT-35 autonomous agents, proposal-only: agent_definitions default disabled and can only be enabled while
--      the autonomous_agents switch is on (admin only). Agents may only create agent_proposals; a human admin
--      approves or rejects each proposal. There is deliberately NO execution door in this migration: approving a
--      proposal records the decision and executes nothing.
-- All writes go through the audited SECURITY DEFINER doors below; direct table writes are trigger-guarded.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.collaboration_settings (
  key text PRIMARY KEY CHECK (key IN ('canvas', 'template_gallery', 'chat_channels', 'video_comments', 'calls', 'autonomous_agents')),
  enabled boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.collaboration_settings (key, enabled) VALUES
  ('canvas', true), ('template_gallery', true), ('chat_channels', true), ('video_comments', true),
  ('calls', false), ('autonomous_agents', false)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.canvas_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('mind_map', 'whiteboard')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  document jsonb NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb CHECK (jsonb_typeof(document) = 'object'),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
  owner_id uuid NOT NULL REFERENCES users (id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id)
);
CREATE TABLE IF NOT EXISTS public.canvas_members (
  canvas_id uuid NOT NULL REFERENCES public.canvas_documents (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'editor')),
  PRIMARY KEY (canvas_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.gallery_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('register', 'document', 'board')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  category text NOT NULL DEFAULT 'general' CHECK (char_length(btrim(category)) BETWEEN 1 AND 80),
  tags text[] NOT NULL DEFAULT '{}',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  published boolean NOT NULL DEFAULT false,
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  owner_id uuid NOT NULL REFERENCES users (id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  topic text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 500),
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.chat_channel_members (
  channel_id uuid NOT NULL REFERENCES public.chat_channels (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.chat_channel_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES public.chat_channels (id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users (id),
  parent_id uuid REFERENCES public.chat_channel_messages (id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_channel_messages_channel ON public.chat_channel_messages (channel_id, created_at);

CREATE TABLE IF NOT EXISTS public.call_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES public.chat_channels (id) ON DELETE CASCADE,
  started_by uuid NOT NULL REFERENCES users (id),
  provider text NOT NULL CHECK (char_length(btrim(provider)) BETWEEN 1 AND 80),
  join_url text CHECK (join_url IS NULL OR join_url ~ '^https://'),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'active', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.video_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_ref text NOT NULL CHECK (char_length(btrim(media_ref)) BETWEEN 1 AND 300),
  timestamp_ms integer NOT NULL CHECK (timestamp_ms >= 0),
  pin_x numeric CHECK (pin_x IS NULL OR (pin_x >= 0 AND pin_x <= 1)),
  pin_y numeric CHECK (pin_y IS NULL OR (pin_y >= 0 AND pin_y <= 1)),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  author_id uuid NOT NULL REFERENCES users (id),
  parent_id uuid REFERENCES public.video_comments (id) ON DELETE CASCADE,
  resolved boolean NOT NULL DEFAULT false,
  resolved_by uuid REFERENCES users (id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pin_x IS NULL) = (pin_y IS NULL))
);
CREATE INDEX IF NOT EXISTS video_comments_media ON public.video_comments (media_ref, timestamp_ms);

CREATE TABLE IF NOT EXISTS public.agent_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  trigger_kind text NOT NULL DEFAULT 'manual' CHECK (trigger_kind IN ('manual', 'schedule', 'event')),
  schedule text CHECK (schedule IS NULL OR char_length(schedule) <= 200),
  instructions text NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 8000),
  enabled boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users (id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agent_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.agent_definitions (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  action jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(action) = 'object'),
  rationale text NOT NULL DEFAULT '' CHECK (char_length(rationale) <= 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES users (id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collaboration_settings','canvas_documents','canvas_members','gallery_templates',
      'chat_channels','chat_channel_members','chat_channel_messages','call_sessions','video_comments',
      'agent_definitions','agent_proposals'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.collab_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_in_admin_path() THEN
    RAISE EXCEPTION 'permission denied: collaboration rows change only through their audited functions (migration 9408)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collaboration_settings','canvas_documents','canvas_members','gallery_templates',
      'chat_channels','chat_channel_members','chat_channel_messages','call_sessions','video_comments',
      'agent_definitions','agent_proposals'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.collab_guarded()', t, t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.collab_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.app_actor();
END $$;

CREATE OR REPLACE FUNCTION public.collab_enabled(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT enabled FROM public.collaboration_settings WHERE key = p_key), false)
$$;

CREATE OR REPLACE FUNCTION public.collab_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_actor();
  IF NOT public.collab_enabled(p_key) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This feature is switched off by an administrator: ' || p_key));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.collaboration_settings_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_actor();
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'key', key, 'enabled', enabled, 'config', config, 'updated_at', updated_at) ORDER BY key), '[]'::jsonb)
    FROM public.collaboration_settings));
END $$;

CREATE OR REPLACE FUNCTION public.collaboration_setting_save(p_key text, p_enabled boolean, p_config jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_actor();
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT jsonb_build_object('key', key, 'enabled', enabled, 'config', config) INTO before
    FROM public.collaboration_settings WHERE key = p_key FOR UPDATE;
  IF before IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.collaboration_settings SET enabled = p_enabled,
    config = coalesce(p_config, config), updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE key = p_key;
  -- Switching agents off also disables every agent definition: no agent survives its master switch.
  IF p_key = 'autonomous_agents' AND NOT p_enabled THEN
    UPDATE public.agent_definitions SET enabled = false, updated_at = clock_timestamp() WHERE enabled;
  END IF;
  SELECT jsonb_build_object('key', key, 'enabled', enabled, 'config', config) INTO after
    FROM public.collaboration_settings WHERE key = p_key;
  PERFORM public.log_audit_write('collaboration_setting_save', 'collaboration_setting', p_key, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- FT-36 / FT-37 canvas -------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.canvas_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE me uuid := public.collab_actor();
BEGIN
  PERFORM public.collab_require('canvas');
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'title', c.title, 'document', c.document, 'visibility', c.visibility,
      'owner_id', c.owner_id, 'version', c.version, 'updated_at', c.updated_at) ORDER BY c.updated_at DESC), '[]'::jsonb)
    FROM public.canvas_documents c
    WHERE c.owner_id = me OR public.app_actor_is_system_admin()
       OR (c.visibility = 'shared' AND EXISTS (SELECT 1 FROM public.canvas_members m WHERE m.canvas_id = c.id AND m.user_id = me))));
END $$;

CREATE OR REPLACE FUNCTION public.canvas_save(p_id uuid, p_kind text, p_title text, p_document jsonb,
  p_visibility text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.canvas_documents%ROWTYPE; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('canvas');
  IF p_kind NOT IN ('mind_map', 'whiteboard') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'mind_map or whiteboard.')); END IF;
  IF p_document IS NULL OR jsonb_typeof(p_document) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A canvas document object is required.')); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.canvas_documents WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF cur.owner_id <> me AND NOT public.app_actor_is_system_admin()
       AND NOT EXISTS (SELECT 1 FROM public.canvas_members m WHERE m.canvas_id = p_id AND m.user_id = me AND m.role = 'editor')
      THEN PERFORM public.wf_err('action_forbidden'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This canvas changed. Reload and try again.')); END IF;
    UPDATE public.canvas_documents SET kind = p_kind, title = btrim(p_title), document = p_document,
      visibility = p_visibility, version = version + 1, updated_at = clock_timestamp(), updated_by = me WHERE id = p_id;
    rid := p_id;
  ELSE
    INSERT INTO public.canvas_documents (kind, title, document, visibility, owner_id, updated_by)
    VALUES (p_kind, btrim(p_title), p_document, p_visibility, me, me) RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.canvas_documents WHERE id = rid;
  PERFORM public.log_audit_write('canvas_save', 'canvas_document', rid::text, NULL,
    jsonb_build_object('kind', cur.kind, 'title', cur.title, 'visibility', cur.visibility, 'version', cur.version), btrim(p_reason));
  RETURN jsonb_build_object('id', cur.id, 'kind', cur.kind, 'title', cur.title, 'document', cur.document,
    'visibility', cur.visibility, 'owner_id', cur.owner_id, 'version', cur.version);
END $$;

CREATE OR REPLACE FUNCTION public.canvas_member_save(p_canvas uuid, p_user uuid, p_role text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.canvas_documents%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('canvas');
  SELECT * INTO cur FROM public.canvas_documents WHERE id = p_canvas FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.owner_id <> me AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_role IS NULL THEN
    DELETE FROM public.canvas_members WHERE canvas_id = p_canvas AND user_id = p_user;
  ELSE
    INSERT INTO public.canvas_members (canvas_id, user_id, role) VALUES (p_canvas, p_user, p_role)
    ON CONFLICT (canvas_id, user_id) DO UPDATE SET role = EXCLUDED.role;
    UPDATE public.canvas_documents SET visibility = 'shared', updated_at = clock_timestamp() WHERE id = p_canvas;
  END IF;
  PERFORM public.log_audit_write('canvas_member_save', 'canvas_document', p_canvas::text, NULL,
    jsonb_build_object('user_id', p_user, 'role', p_role), btrim(p_reason));
  RETURN jsonb_build_object('canvas_id', p_canvas, 'user_id', p_user, 'role', p_role);
END $$;

CREATE OR REPLACE FUNCTION public.canvas_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.canvas_documents%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.canvas_documents WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.owner_id <> me AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  DELETE FROM public.canvas_documents WHERE id = p_id;
  PERFORM public.log_audit_write('canvas_delete', 'canvas_document', p_id::text,
    jsonb_build_object('kind', cur.kind, 'title', cur.title), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id);
END $$;

-- FT-40 template gallery -----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gallery_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE me uuid := public.collab_actor();
BEGIN
  PERFORM public.collab_require('template_gallery');
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'title', g.title, 'description', g.description, 'category', g.category,
      'tags', g.tags, 'payload', g.payload, 'published', g.published, 'use_count', g.use_count,
      'owner_id', g.owner_id, 'version', g.version) ORDER BY g.category, g.title), '[]'::jsonb)
    FROM public.gallery_templates g
    WHERE g.published OR g.owner_id = me OR public.app_actor_is_system_admin()));
END $$;

CREATE OR REPLACE FUNCTION public.gallery_save(p_id uuid, p_kind text, p_title text, p_description text,
  p_category text, p_tags text[], p_payload jsonb, p_published boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.gallery_templates%ROWTYPE; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('template_gallery');
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.gallery_templates WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF cur.owner_id <> me AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This template changed. Reload and try again.')); END IF;
    UPDATE public.gallery_templates SET kind = p_kind, title = btrim(p_title), description = coalesce(p_description, ''),
      category = btrim(p_category), tags = coalesce(p_tags, '{}'), payload = p_payload, published = p_published,
      version = version + 1, updated_at = clock_timestamp() WHERE id = p_id;
    rid := p_id;
  ELSE
    INSERT INTO public.gallery_templates (kind, title, description, category, tags, payload, published, owner_id)
    VALUES (p_kind, btrim(p_title), coalesce(p_description, ''), btrim(p_category), coalesce(p_tags, '{}'), p_payload, p_published, me)
    RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.gallery_templates WHERE id = rid;
  PERFORM public.log_audit_write('gallery_template_save', 'gallery_template', rid::text, NULL,
    jsonb_build_object('kind', cur.kind, 'title', cur.title, 'published', cur.published, 'version', cur.version), btrim(p_reason));
  RETURN jsonb_build_object('id', cur.id, 'kind', cur.kind, 'title', cur.title, 'published', cur.published,
    'use_count', cur.use_count, 'version', cur.version);
END $$;

CREATE OR REPLACE FUNCTION public.gallery_instantiate(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.gallery_templates%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('template_gallery');
  SELECT * INTO cur FROM public.gallery_templates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR (NOT cur.published AND cur.owner_id <> me AND NOT public.app_actor_is_system_admin())
    THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.gallery_templates SET use_count = use_count + 1, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('gallery_template_instantiate', 'gallery_template', p_id::text, NULL,
    jsonb_build_object('kind', cur.kind, 'title', cur.title), btrim(p_reason));
  RETURN jsonb_build_object('template_id', cur.id, 'kind', cur.kind, 'title', cur.title, 'payload', cur.payload);
END $$;

-- FT-41 chat channels + calls ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.channel_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE me uuid := public.collab_actor();
BEGIN
  PERFORM public.collab_require('chat_channels');
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'topic', c.topic, 'visibility', c.visibility, 'archived', c.archived,
      'member', EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = c.id AND m.user_id = me))
      ORDER BY c.name), '[]'::jsonb)
    FROM public.chat_channels c
    WHERE c.visibility = 'public' OR public.app_actor_is_system_admin()
       OR EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = c.id AND m.user_id = me)));
END $$;

CREATE OR REPLACE FUNCTION public.channel_save(p_id uuid, p_name text, p_topic text, p_visibility text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.chat_channels%ROWTYPE; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('chat_channels');
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.chat_channels WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_actor_is_system_admin()
       AND NOT EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_id AND m.user_id = me AND m.role = 'admin')
      THEN PERFORM public.wf_err('action_forbidden'); END IF;
    UPDATE public.chat_channels SET name = p_name, topic = coalesce(p_topic, ''), visibility = p_visibility,
      updated_at = clock_timestamp() WHERE id = p_id;
    rid := p_id;
  ELSE
    INSERT INTO public.chat_channels (name, topic, visibility, created_by)
    VALUES (p_name, coalesce(p_topic, ''), p_visibility, me) RETURNING id INTO rid;
    INSERT INTO public.chat_channel_members (channel_id, user_id, role) VALUES (rid, me, 'admin');
  END IF;
  SELECT * INTO cur FROM public.chat_channels WHERE id = rid;
  PERFORM public.log_audit_write('chat_channel_save', 'chat_channel', rid::text, NULL,
    jsonb_build_object('name', cur.name, 'visibility', cur.visibility), btrim(p_reason));
  RETURN jsonb_build_object('id', cur.id, 'name', cur.name, 'topic', cur.topic, 'visibility', cur.visibility, 'archived', cur.archived);
END $$;

CREATE OR REPLACE FUNCTION public.channel_join(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.chat_channels%ROWTYPE;
BEGIN
  PERFORM public.collab_require('chat_channels');
  SELECT * INTO cur FROM public.chat_channels WHERE id = p_id;
  IF NOT FOUND OR cur.archived THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.visibility = 'private' AND NOT public.app_actor_is_system_admin()
     AND NOT EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_id AND m.user_id = me)
    THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.chat_channel_members (channel_id, user_id) VALUES (p_id, me) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('channel_id', p_id, 'member', true);
END $$;

CREATE OR REPLACE FUNCTION public.channel_messages(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE me uuid := public.collab_actor();
BEGIN
  PERFORM public.collab_require('chat_channels');
  IF NOT EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_id AND m.user_id = me)
     AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'channel_id', m.channel_id, 'author_id', m.author_id, 'parent_id', m.parent_id,
      'body', m.body, 'created_at', m.created_at) ORDER BY m.created_at), '[]'::jsonb)
    FROM public.chat_channel_messages m WHERE m.channel_id = p_id));
END $$;

CREATE OR REPLACE FUNCTION public.channel_message_post(p_id uuid, p_body text, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); mid uuid;
BEGIN
  PERFORM public.collab_require('chat_channels');
  IF NOT EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_id AND m.user_id = me)
    THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.chat_channel_messages m WHERE m.id = p_parent AND m.channel_id = p_id)
    THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The parent message is not in this channel.')); END IF;
  INSERT INTO public.chat_channel_messages (channel_id, author_id, parent_id, body)
  VALUES (p_id, me, p_parent, btrim(p_body)) RETURNING id INTO mid;
  RETURN jsonb_build_object('id', mid, 'channel_id', p_id, 'author_id', me, 'parent_id', p_parent, 'body', btrim(p_body));
END $$;

CREATE OR REPLACE FUNCTION public.call_start(p_channel uuid, p_provider text, p_join_url text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  -- External activation is OFF by default: refuse before touching any provider (none is contacted here at all).
  PERFORM public.collab_require('calls');
  IF NOT EXISTS (SELECT 1 FROM public.chat_channel_members m WHERE m.channel_id = p_channel AND m.user_id = me)
    THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.call_sessions (channel_id, started_by, provider, join_url, status)
  VALUES (p_channel, me, btrim(p_provider), p_join_url, 'requested') RETURNING id INTO cid;
  PERFORM public.log_audit_write('call_start', 'call_session', cid::text, NULL,
    jsonb_build_object('channel_id', p_channel, 'provider', p_provider), btrim(p_reason));
  RETURN jsonb_build_object('id', cid, 'channel_id', p_channel, 'provider', p_provider, 'join_url', p_join_url, 'status', 'requested');
END $$;

CREATE OR REPLACE FUNCTION public.call_end(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.call_sessions%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.call_sessions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.started_by <> me AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.call_sessions SET status = 'ended', ended_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('call_end', 'call_session', p_id::text, NULL,
    jsonb_build_object('status', 'ended'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'ended');
END $$;

-- FT-44 video comments -------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.video_comment_list(p_media_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_require('video_comments');
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'media_ref', v.media_ref, 'timestamp_ms', v.timestamp_ms, 'pin_x', v.pin_x, 'pin_y', v.pin_y,
      'body', v.body, 'author_id', v.author_id, 'parent_id', v.parent_id, 'resolved', v.resolved,
      'created_at', v.created_at) ORDER BY v.timestamp_ms, v.created_at), '[]'::jsonb)
    FROM public.video_comments v WHERE v.media_ref = p_media_ref));
END $$;

CREATE OR REPLACE FUNCTION public.video_comment_save(p_media_ref text, p_timestamp_ms integer, p_pin_x numeric,
  p_pin_y numeric, p_body text, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); vid uuid;
BEGIN
  PERFORM public.collab_require('video_comments');
  IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.video_comments v WHERE v.id = p_parent AND v.media_ref = p_media_ref)
    THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The parent comment is not on this video.')); END IF;
  INSERT INTO public.video_comments (media_ref, timestamp_ms, pin_x, pin_y, body, author_id, parent_id)
  VALUES (btrim(p_media_ref), p_timestamp_ms, p_pin_x, p_pin_y, btrim(p_body), me, p_parent) RETURNING id INTO vid;
  RETURN jsonb_build_object('id', vid, 'media_ref', btrim(p_media_ref), 'timestamp_ms', p_timestamp_ms,
    'pin_x', p_pin_x, 'pin_y', p_pin_y, 'body', btrim(p_body), 'resolved', false);
END $$;

CREATE OR REPLACE FUNCTION public.video_comment_resolve(p_id uuid, p_resolved boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.video_comments%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.collab_require('video_comments');
  SELECT * INTO cur FROM public.video_comments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.author_id <> me AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.video_comments SET resolved = p_resolved,
    resolved_by = CASE WHEN p_resolved THEN me ELSE NULL END,
    resolved_at = CASE WHEN p_resolved THEN clock_timestamp() ELSE NULL END WHERE id = p_id;
  PERFORM public.log_audit_write('video_comment_resolve', 'video_comment', p_id::text, NULL,
    jsonb_build_object('resolved', p_resolved), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'resolved', p_resolved);
END $$;

-- FT-35 autonomous agents (proposal-only; no execution door) ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agent_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.collab_actor();
  RETURN jsonb_build_object(
    'enabled', public.collab_enabled('autonomous_agents'),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'description', a.description, 'trigger_kind', a.trigger_kind,
      'schedule', a.schedule, 'instructions', a.instructions, 'enabled', a.enabled, 'version', a.version)
      ORDER BY a.name), '[]'::jsonb) FROM public.agent_definitions a),
    'proposals', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'agent_id', p.agent_id, 'title', p.title, 'action', p.action, 'rationale', p.rationale,
      'status', p.status, 'decided_by', p.decided_by, 'decided_at', p.decided_at) ORDER BY p.created_at DESC), '[]'::jsonb)
      FROM public.agent_proposals p));
END $$;

CREATE OR REPLACE FUNCTION public.agent_save(p_id uuid, p_name text, p_description text, p_trigger_kind text,
  p_schedule text, p_instructions text, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.agent_definitions%ROWTYPE; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_enabled AND NOT public.collab_enabled('autonomous_agents') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Autonomous agents are switched off by an administrator. Enable the master switch first.'));
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agent_definitions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This agent changed. Reload and try again.')); END IF;
    UPDATE public.agent_definitions SET name = btrim(p_name), description = coalesce(p_description, ''),
      trigger_kind = p_trigger_kind, schedule = p_schedule, instructions = coalesce(p_instructions, ''),
      enabled = p_enabled, version = version + 1, updated_at = clock_timestamp() WHERE id = p_id;
    rid := p_id;
  ELSE
    INSERT INTO public.agent_definitions (name, description, trigger_kind, schedule, instructions, enabled, created_by)
    VALUES (btrim(p_name), coalesce(p_description, ''), p_trigger_kind, p_schedule, coalesce(p_instructions, ''), p_enabled, me)
    RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.agent_definitions WHERE id = rid;
  PERFORM public.log_audit_write('agent_definition_save', 'agent_definition', rid::text, NULL,
    jsonb_build_object('name', cur.name, 'enabled', cur.enabled, 'trigger_kind', cur.trigger_kind), btrim(p_reason));
  RETURN jsonb_build_object('id', cur.id, 'name', cur.name, 'enabled', cur.enabled, 'version', cur.version);
END $$;

CREATE OR REPLACE FUNCTION public.agent_proposal_create(p_agent uuid, p_title text, p_action jsonb, p_rationale text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.agent_definitions%ROWTYPE; pid uuid;
BEGIN
  PERFORM public.collab_actor();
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

CREATE OR REPLACE FUNCTION public.agent_proposal_decide(p_id uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.collab_actor(); cur public.agent_proposals%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'approved or rejected.')); END IF;
  SELECT * INTO cur FROM public.agent_proposals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'pending' THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This proposal was already decided.')); END IF;
  -- Approval records the human decision only. Nothing is executed here, by design.
  UPDATE public.agent_proposals SET status = p_decision, decided_by = me,
    decided_at = clock_timestamp(), decision_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM public.log_audit_write('agent_proposal_decide', 'agent_proposal', p_id::text,
    jsonb_build_object('status', cur.status), jsonb_build_object('status', p_decision, 'executed', false), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', p_decision, 'executed', false);
END $$;

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('canvas_documents' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker ||
      '''collaboration_settings'', ''canvas_documents'', ''canvas_members'', ''gallery_templates'', ''chat_channels'', ''chat_channel_members'', ''chat_channel_messages'', ''call_sessions'', ''video_comments'', ''agent_definitions'', ''agent_proposals'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['collab_guarded()','collab_actor()','collab_enabled(text)','collab_require(text)',
      'collaboration_settings_list()','collaboration_setting_save(text,boolean,jsonb,text)',
      'canvas_list()','canvas_save(uuid,text,text,jsonb,text,text,integer)','canvas_member_save(uuid,uuid,text,text)','canvas_delete(uuid,text)',
      'gallery_list()','gallery_save(uuid,text,text,text,text,text[],jsonb,boolean,text,integer)','gallery_instantiate(uuid,text)',
      'channel_list()','channel_save(uuid,text,text,text,text)','channel_join(uuid)','channel_messages(uuid)',
      'channel_message_post(uuid,text,uuid)','call_start(uuid,text,text,text)','call_end(uuid,text)',
      'video_comment_list(text)','video_comment_save(text,integer,numeric,numeric,text,uuid)','video_comment_resolve(uuid,boolean,text)',
      'agent_list()','agent_save(uuid,text,text,text,text,text,boolean,text,integer)',
      'agent_proposal_create(uuid,text,jsonb,text)','agent_proposal_decide(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION collaboration_settings_list(), collaboration_setting_save(text,boolean,jsonb,text),
      canvas_list(), canvas_save(uuid,text,text,jsonb,text,text,integer), canvas_member_save(uuid,uuid,text,text), canvas_delete(uuid,text),
      gallery_list(), gallery_save(uuid,text,text,text,text,text[],jsonb,boolean,text,integer), gallery_instantiate(uuid,text),
      channel_list(), channel_save(uuid,text,text,text,text), channel_join(uuid), channel_messages(uuid),
      channel_message_post(uuid,text,uuid), call_start(uuid,text,text,text), call_end(uuid,text),
      video_comment_list(text), video_comment_save(text,integer,numeric,numeric,text,uuid), video_comment_resolve(uuid,boolean,text),
      agent_list(), agent_save(uuid,text,text,text,text,text,boolean,text,integer),
      agent_proposal_create(uuid,text,jsonb,text), agent_proposal_decide(uuid,text,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('collaboration_lane_applied', 'collaboration', NULL,
        jsonb_build_object('migration', 9408, 'calls_default', false, 'autonomous_agents_default', false, 'agent_execution', 'none-proposal-only'),
        'FT-35/36/37/40/41/44: collaboration lane (migration 9408).');

-- RLS (A3 SEC review): every collaboration table is definer-only, the 1406 form: ENABLE + FORCE ROW LEVEL
-- SECURITY with one policy for pmis_definer; the application roles hold nothing. The audited SECURITY DEFINER
-- doors below (and the trigger guard above) are the only write path. The reset owner is BYPASSRLS (0152).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collaboration_settings','canvas_documents','canvas_members','gallery_templates',
      'chat_channels','chat_channel_members','chat_channel_messages','call_sessions','video_comments',
      'agent_definitions','agent_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_definer ON public.%I', t, t);
    EXECUTE format('CREATE POLICY %I_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t, t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;

-- The reset plan (0152) classifies all eleven as KEEP (patched after api_tokens above); the reset owner
-- needs SELECT and UPDATE on every KEEP table (its checks require them) and is BYPASSRLS, so FORCE RLS
-- does not block the reset.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.collaboration_settings, public.canvas_documents, public.canvas_members,
      public.gallery_templates, public.chat_channels, public.chat_channel_members, public.chat_channel_messages,
      public.call_sessions, public.video_comments, public.agent_definitions, public.agent_proposals TO pmis_reset_owner;
  END IF;
END $$;
