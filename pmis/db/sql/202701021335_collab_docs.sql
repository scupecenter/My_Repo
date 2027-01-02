-- 202701021335_collab_docs (FT-09, contract 0.15.4258): collaborative rich docs.
-- Mirror: db/sql/202701021335_collab_docs.sql (kept identical).
--
-- WHY. Meeting minutes, method statements, snag reports and handover notes live today as uploaded files (or outside the system), so their
-- content is not searchable as structured discussion, cannot be commented inline, and cannot spawn tasks. A doc is an editable page linked
-- to a site, a task or a register record, co-edited with presence, inline comments with @mentions, text converted into a task checklist
-- item, a shareable link, and PDF export through the existing Chromium PDF engine.
--
-- WHAT THIS ADDS (and nothing else):
--   1. doc_pages: one row per doc (title, optional site / task / register+record link, body as blocks — the same JSON shape as the wiki
--      editor — plain body_text for search, version, share token). doc_comments: inline comments anchored to a quoted span of text, with
--      @mentions and a resolved flag. doc_editors: presence heartbeats (2 minutes, advisory only, never a lock).
--   2. doc_page_save / doc_comment_add / doc_comment_resolve / doc_text_to_task / doc_share / doc_presence_ping: the only write doors,
--      definer-owned like the rest of the engine. Saving needs the Library view (checked by the API) and refuses a stale version (412).
--      Text-to-task creates a checklist item on the linked task through the existing task_checklist_add, so the normal task rights apply.
--      doc_share mints or revokes the shareable link: only the doc's creator or a System Admin (checked by the API and again here),
--      audited as doc_share_created / doc_share_revoked. The token is a random 244-bit value stored only as a sha256 hash (share_token_hash); it is returned once by doc_share, revoking clears it, and enabling again mints a new one. doc_page_shared is the only share-link read door.
--   3. No new dependency: co-editing is presence + optimistic versions (no OT/CRDT); the editor component is the shared RichDocEditor.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.doc_pages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  site_id       uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  task_id       uuid REFERENCES public.task_instances (id) ON DELETE SET NULL,
  register_key  text,
  record_id     uuid,
  body          jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(body) = 'array'),
  body_text     text NOT NULL DEFAULT '' CHECK (length(body_text) <= 100000),
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  share_token_hash text UNIQUE,  -- sha256 (hex) of the link token; the token itself is never stored and is shown once, to the person who mints it
  created_by    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doc_pages_site ON public.doc_pages (site_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS doc_pages_task ON public.doc_pages (task_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS doc_pages_record ON public.doc_pages (register_key, record_id);

CREATE TABLE IF NOT EXISTS public.doc_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id       uuid NOT NULL REFERENCES public.doc_pages (id) ON DELETE CASCADE,
  anchor_text  text NOT NULL CHECK (length(btrim(anchor_text)) BETWEEN 1 AND 500),
  anchor_start integer NOT NULL DEFAULT 0 CHECK (anchor_start >= 0),
  anchor_end   integer NOT NULL DEFAULT 0 CHECK (anchor_end >= anchor_start),
  body         text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  author_id    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  mentions     uuid[] NOT NULL DEFAULT '{}',
  resolved     boolean NOT NULL DEFAULT false,
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doc_comments_doc ON public.doc_comments (doc_id, created_at);

CREATE TABLE IF NOT EXISTS public.doc_editors (
  doc_id       uuid NOT NULL REFERENCES public.doc_pages (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, user_id)
);

ALTER TABLE public.doc_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.doc_pages;
-- Only the creator, a System Admin or a Library viewer reads a page row; a share-link reader goes through doc_page_shared (definer, exact token hash). The share hash setting counts only while the definer owner runs the read (a plain session cannot forge it).
CREATE POLICY rls_select ON public.doc_pages FOR SELECT TO sham_app, pmis_app
  USING (
  public.app_actor() IS NOT NULL AND (created_by = public.app_actor() OR public.app_actor_is_system_admin() OR public.app_has_permission(public.app_actor(), 'library', 'view'::"PermissionAction")
    OR (current_user IN ('sham_definer', 'sham_definer') AND share_token_hash = nullif(current_setting('app.doc_share_hash', true), ''))));
ALTER TABLE public.doc_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_comments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.doc_comments;
CREATE POLICY rls_select ON public.doc_comments FOR SELECT TO sham_app, pmis_app
  USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.doc_editors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_editors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.doc_editors;
CREATE POLICY rls_select ON public.doc_editors FOR SELECT TO sham_app, pmis_app
  USING (public.app_actor() IS NOT NULL);

DROP TRIGGER IF EXISTS a_wf_backstop ON public.doc_pages;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.doc_pages FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
DROP TRIGGER IF EXISTS a_wf_backstop ON public.doc_comments;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.doc_comments FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
DROP TRIGGER IF EXISTS a_wf_backstop ON public.doc_editors;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.doc_editors FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE OR REPLACE FUNCTION public.doc_page_json(p doc_pages) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'title', p.title, 'site_id', p.site_id, 'task_id', p.task_id,
    'register_key', p.register_key, 'record_id', p.record_id, 'body', p.body, 'body_text', p.body_text,
    'version', p.version, 'share_enabled', (p.share_token_hash IS NOT NULL), 'created_by', p.created_by,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.doc_comment_json(c doc_comments) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'doc_id', c.doc_id, 'anchor_text', c.anchor_text, 'anchor_start', c.anchor_start, 'anchor_end', c.anchor_end,
    'body', c.body, 'author_id', c.author_id, 'mentions', c.mentions, 'resolved', c.resolved,
    'resolved_at', c.resolved_at, 'resolved_by', c.resolved_by, 'created_at', c.created_at)
$$;

-- Create or save a doc. A save refuses a stale version (412). Links are checked: the site, the task and the register record must exist.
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

-- An inline comment on a quoted span of the doc text. Mentions arrive resolved by the API (common/mentions.ts).
CREATE OR REPLACE FUNCTION public.doc_comment_add(p_doc uuid, p_anchor_text text, p_anchor_start integer, p_anchor_end integer, p_body text, p_mentions uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.doc_comments%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.doc_pages WHERE id = p_doc) THEN PERFORM public.wf_err('not_found'); END IF;
  IF length(btrim(coalesce(p_anchor_text, ''))) < 1 OR length(btrim(coalesce(p_anchor_text, ''))) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/anchor_text', 'code', 'invalid_length', 'message', 'Quote the text in 1 to 500 characters.'))));
  END IF;
  IF length(btrim(coalesce(p_body, ''))) < 1 OR length(btrim(coalesce(p_body, ''))) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid_length', 'message', 'Write the comment in 1 to 2000 characters.'))));
  END IF;
  INSERT INTO public.doc_comments (doc_id, anchor_text, anchor_start, anchor_end, body, author_id, mentions)
    VALUES (p_doc, btrim(p_anchor_text), coalesce(p_anchor_start, 0), coalesce(p_anchor_end, 0), btrim(p_body), public.app_actor(), coalesce(p_mentions, '{}'))
    RETURNING * INTO c;
  RETURN public.doc_comment_json(c);
END $$;

-- Resolve or reopen a comment: its author or a System Admin.
CREATE OR REPLACE FUNCTION public.doc_comment_resolve(p_id uuid, p_resolved boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.doc_comments%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.doc_comments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.app_actor_is_system_admin() AND c.author_id IS DISTINCT FROM public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  UPDATE public.doc_comments
     SET resolved = coalesce(p_resolved, false),
         resolved_at = CASE WHEN coalesce(p_resolved, false) THEN now() ELSE NULL END,
         resolved_by = CASE WHEN coalesce(p_resolved, false) THEN public.app_actor() ELSE NULL END
   WHERE id = p_id RETURNING * INTO c;
  RETURN public.doc_comment_json(c);
END $$;

-- Convert text into a task item: a checklist item on the task (the doc's own task, or the one the caller names), through the existing
-- task_checklist_add, so the task's own rights apply. The text is the item label (at most 200 characters).
CREATE OR REPLACE FUNCTION public.doc_text_to_task(p_doc uuid, p_task uuid, p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d public.doc_pages%ROWTYPE;
  task uuid := p_task;
  label text := left(btrim(coalesce(p_text, '')), 200);
  item uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF length(label) < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/text', 'code', 'invalid_length', 'message', 'Select the text to convert.'))));
  END IF;
  SELECT * INTO d FROM public.doc_pages WHERE id = p_doc;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF task IS NULL THEN task := d.task_id; END IF;
  IF task IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'invalid', 'message', 'Link the doc to a task first, or name one.'))));
  END IF;
  item := public.task_checklist_add(task, label);
  RETURN jsonb_build_object('checklist_item_id', item, 'task_id', task, 'label', label);
END $$;

-- Mint or revoke the shareable link token. Anyone with the link and a signed-in account can read this one doc.
-- Only the doc's creator or a System Admin may mint or revoke (dashboard-share precedent): the link bypasses the
-- Library view, so a mere viewer must never create one. Mint and revoke are audited (doc_share_created / doc_share_revoked).
CREATE OR REPLACE FUNCTION public.doc_share(p_id uuid, p_enable boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d public.doc_pages%ROWTYPE;
  was_enabled boolean;
  tok text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.doc_pages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF d.created_by IS DISTINCT FROM public.app_actor() AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'doc share: only the creator or a System Admin mints or revokes a link' USING ERRCODE = 'insufficient_privilege';
  END IF;
  was_enabled := d.share_token_hash IS NOT NULL;
  tok := CASE WHEN coalesce(p_enable, false) THEN replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') ELSE NULL END;
  UPDATE public.doc_pages
     SET share_token_hash = CASE WHEN tok IS NOT NULL THEN encode(sha256(convert_to(tok, 'UTF8')), 'hex') ELSE NULL END,
         version = version + 1, updated_at = now()
   WHERE id = p_id RETURNING * INTO d;
  PERFORM public.log_audit_write(CASE WHEN coalesce(p_enable, false) THEN 'doc_share_created' ELSE 'doc_share_revoked' END,
    'doc', p_id::text, jsonb_build_object('share_enabled', was_enabled),
    jsonb_build_object('share_enabled', coalesce(p_enable, false)), NULL);
  -- The raw token is returned here once and never again: enabling an already shared doc replaces the old link.
  RETURN public.doc_page_json(d) || jsonb_build_object('share_token', tok);
END $$;

-- Read one doc by its share token: the caller sends the token, the function compares sha256 and returns the page (no token), or NULL.
CREATE OR REPLACE FUNCTION public.doc_page_shared(p_id uuid, p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d public.doc_pages%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_token IS NULL OR p_token = '' THEN RETURN NULL; END IF;
  -- The row policy lets exactly this hash through for the length of this call (dashboard-share 1120 pattern).
  PERFORM set_config('app.doc_share_hash', encode(sha256(convert_to(p_token, 'UTF8')), 'hex'), true);
  SELECT * INTO d FROM public.doc_pages WHERE id = p_id AND share_token_hash = nullif(current_setting('app.doc_share_hash', true), '');
  PERFORM set_config('app.doc_share_hash', '', true);
  IF d.id IS NULL THEN RETURN NULL; END IF;
  RETURN public.doc_page_json(d);
END $$;

-- Presence (advisory only, never a lock): the editor's heartbeat keeps a row fresh (2 minutes); the list shows the other editors now.
CREATE OR REPLACE FUNCTION public.doc_presence_ping(p_doc uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.doc_pages WHERE id = p_doc) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.doc_editors (doc_id, user_id, heartbeat_at) VALUES (p_doc, public.app_actor(), now())
    ON CONFLICT (doc_id, user_id) DO UPDATE SET heartbeat_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.doc_presence_list(p_doc uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.user_id, 'display_name', u.display_name, 'employee_id', u.employee_id, 'since', e.heartbeat_at) ORDER BY u.display_name), '[]'::jsonb)
  FROM public.doc_editors e JOIN public.users u ON u.id = e.user_id
  WHERE e.doc_id = p_doc AND e.heartbeat_at > now() - interval '2 minutes'
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.doc_pages, public.doc_comments, public.doc_editors TO sham_definer;
GRANT SELECT ON public.doc_pages, public.doc_comments, public.doc_editors TO sham_app;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_page_json(doc_pages)', 'doc_comment_json(doc_comments)', 'doc_presence_list(uuid)',
    'doc_page_save(uuid,text,uuid,uuid,text,uuid,jsonb,text,integer)', 'doc_comment_add(uuid,text,integer,integer,text,uuid[])',
    'doc_comment_resolve(uuid,boolean)', 'doc_text_to_task(uuid,uuid,text)', 'doc_share(uuid,boolean)', 'doc_presence_ping(uuid)', 'doc_page_shared(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.doc_page_json(doc_pages), public.doc_comment_json(doc_comments), public.doc_presence_list(uuid),
      public.doc_page_save(uuid, text, uuid, uuid, text, uuid, jsonb, text, integer), public.doc_comment_add(uuid, text, integer, integer, text, uuid[]),
      public.doc_comment_resolve(uuid, boolean), public.doc_text_to_task(uuid, uuid, text), public.doc_share(uuid, boolean), public.doc_presence_ping(uuid), public.doc_page_shared(uuid, text) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152, 0887/5067 pattern): the docs are Library content, so they go with the documents part.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''doc_pages''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''doc_pages'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''), (''doc_comments'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''), (''doc_editors'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''doc_pages''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''doc_pages'', ''doc_comments'', ''doc_editors'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.doc_pages, public.doc_comments, public.doc_editors TO sham_reset_owner;
