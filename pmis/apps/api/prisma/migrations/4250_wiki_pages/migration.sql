-- 4250_wiki_pages (FT-08, contract 0.15.4250): a wiki / knowledge base with verification.
-- Mirror: db/sql/4250_wiki_pages.sql (kept identical).
--
-- WHY. SOPs, method statements and HSE procedures live today as files in the Library, so nothing shows whether a procedure is current or
-- went stale. A wiki page is an authored page (not a file) with an owner, a verification stamp and a re-verification expiry, organised by
-- team, so a procedure is visibly current or visibly stale.
--
-- WHAT THIS ADDS (and nothing else):
--   1. wiki_pages: one row per page (nested via parent_id, team, title, slug, body as blocks, plain body_text for search, owner, last
--      verification stamp + re-verification period). The verification state (verified / due soon / overdue / never verified) is computed
--      on read from last_verified_at + reverify_days, never stored.
--   2. wiki_page_save / wiki_page_verify: the only write doors, definer-owned like the rest of the engine. Saving needs the Library view
--      (checked by the API) and, on an existing page, the owner or a System Admin; a stale version is refused (412 precondition_failed).
--   3. wiki_verification_due: a new kind of the alert-rules engine (0342, 0699 pattern): it fires for every page whose re-verification
--      falls within days_before days, to the System Admins, with {{page}} {{due}} {{days}}.
--   4. The shared rich-doc editor lives in the web app only (RichDocEditor.tsx, no new dependency): the body is plain JSON blocks.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.wiki_pages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id        uuid REFERENCES public.wiki_pages (id) ON DELETE CASCADE,
  team             text NOT NULL CHECK (length(btrim(team)) BETWEEN 1 AND 60),
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  body             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(body) = 'array'),
  body_text        text NOT NULL DEFAULT '' CHECK (length(body_text) <= 100000),
  owner_id         uuid REFERENCES public.users (id) ON DELETE SET NULL,
  last_verified_at timestamptz,
  verified_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reverify_days    integer NOT NULL DEFAULT 90 CHECK (reverify_days BETWEEN 30 AND 365),
  version          integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by       uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wiki_pages_parent ON public.wiki_pages (parent_id, title);
CREATE INDEX IF NOT EXISTS wiki_pages_team ON public.wiki_pages (team, title);
CREATE INDEX IF NOT EXISTS wiki_pages_owner ON public.wiki_pages (owner_id);

ALTER TABLE public.wiki_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wiki_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.wiki_pages;
CREATE POLICY rls_select ON public.wiki_pages FOR SELECT USING (public.app_actor() IS NOT NULL);

DROP TRIGGER IF EXISTS a_wf_backstop ON public.wiki_pages;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.wiki_pages FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The page as the API returns it, with the computed verification state: verified, due_soon (due within 14 days), overdue, or unverified
-- (never verified). The due date is the last stamp, or the creation when never verified, plus the re-verification period.
CREATE OR REPLACE FUNCTION public.wiki_page_due(p wiki_pages) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(p.last_verified_at, p.created_at) + make_interval(days => p.reverify_days)
$$;

CREATE OR REPLACE FUNCTION public.wiki_page_state(p wiki_pages) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p.last_verified_at IS NULL THEN 'unverified'
              WHEN public.wiki_page_due(p) <= now() THEN 'overdue'
              WHEN public.wiki_page_due(p) <= now() + interval '14 days' THEN 'due_soon'
              ELSE 'verified' END
$$;

CREATE OR REPLACE FUNCTION public.wiki_page_json(p wiki_pages) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'parent_id', p.parent_id, 'team', p.team, 'title', p.title, 'slug', p.slug,
    'body', p.body, 'body_text', p.body_text,
    'owner_id', p.owner_id, 'last_verified_at', p.last_verified_at, 'verified_by', p.verified_by,
    'reverify_days', p.reverify_days, 'verification_state', public.wiki_page_state(p),
    'due_at', public.wiki_page_due(p), 'version', p.version, 'created_by', p.created_by,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

-- Create or save a page. A new page belongs to its owner (the caller when none is given); an existing page is saved only by its owner or
-- a System Admin, and only on the version the caller read (a stale version is 412). The slug is derived from the title when none is given.
CREATE OR REPLACE FUNCTION public.wiki_page_save(p_id uuid, p_parent uuid, p_team text, p_title text, p_slug text, p_body jsonb, p_body_text text, p_owner uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  w public.wiki_pages%ROWTYPE;
  v_slug text := nullif(btrim(coalesce(p_slug, '')), '');
  v_team text := btrim(coalesce(p_team, ''));
  v_title text := btrim(coalesce(p_title, ''));
  v_body_text text := coalesce(p_body_text, '');
  anc uuid; depth int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF length(v_team) < 1 OR length(v_team) > 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid_length', 'message', 'Write the team in 1 to 60 characters.'))));
  END IF;
  IF length(v_title) < 1 OR length(v_title) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/title', 'code', 'invalid_length', 'message', 'Write the title in 1 to 120 characters.'))));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'array' OR jsonb_array_length(p_body) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid', 'message', 'The page body is a list of at most 200 blocks.'))));
  END IF;
  IF length(v_body_text) > 100000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid_length', 'message', 'The page text is at most 100,000 characters.'))));
  END IF;
  IF v_slug IS NULL THEN
    v_slug := btrim(lower(regexp_replace(v_title, '[^a-z0-9]+', '-', 'gi')), '-');
    IF v_slug = '' THEN v_slug := 'page'; END IF;
  END IF;
  IF p_parent IS NOT NULL THEN
    SELECT * INTO w FROM public.wiki_pages WHERE id = p_parent;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    -- A page cannot sit under itself or under one of its own children.
    anc := p_parent;
    WHILE anc IS NOT NULL AND depth < 100 LOOP
      IF p_id IS NOT NULL AND anc = p_id THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A page cannot sit under itself or under one of its own children.')); END IF;
      SELECT parent_id INTO anc FROM public.wiki_pages WHERE id = anc;
      depth := depth + 1;
    END LOOP;
  END IF;
  IF p_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_owner AND status = 'active' AND deleted_at IS NULL AND NOT is_break_glass) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/owner_id', 'code', 'invalid', 'message', 'The owner is an active user.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.wiki_pages (parent_id, team, title, slug, body, body_text, owner_id, created_by)
      VALUES (p_parent, v_team, v_title, v_slug, p_body, v_body_text, coalesce(p_owner, public.app_actor()), public.app_actor())
      RETURNING * INTO w;
  ELSE
    SELECT * INTO w FROM public.wiki_pages WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_actor_is_system_admin() AND w.owner_id IS DISTINCT FROM public.app_actor() THEN
      PERFORM public.wf_err('action_forbidden');
    END IF;
    IF p_version IS NOT NULL AND p_version <> w.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The page changed since you read it. Reload and try again.'));
    END IF;
    UPDATE public.wiki_pages
       SET parent_id = p_parent, team = v_team, title = v_title, slug = v_slug, body = p_body, body_text = v_body_text,
           owner_id = coalesce(p_owner, w.owner_id), version = version + 1, updated_at = now()
     WHERE id = p_id RETURNING * INTO w;
  END IF;
  RETURN public.wiki_page_json(w);
END $$;

CREATE OR REPLACE FUNCTION public.wiki_page_verify(p_id uuid, p_reverify_days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE w public.wiki_pages%ROWTYPE; days int := coalesce(p_reverify_days, 90);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF days < 30 OR days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reverify_days', 'code', 'invalid', 'message', 'The re-verification period is 30 to 365 days.'))));
  END IF;
  SELECT * INTO w FROM public.wiki_pages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.app_actor_is_system_admin() AND w.owner_id IS DISTINCT FROM public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  UPDATE public.wiki_pages
     SET last_verified_at = now(), verified_by = public.app_actor(), reverify_days = days, version = version + 1, updated_at = now()
   WHERE id = p_id RETURNING * INTO w;
  RETURN public.wiki_page_json(w);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.wiki_pages TO pmis_definer;
GRANT SELECT ON public.wiki_pages TO pmis_app;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wiki_page_due(wiki_pages)', 'wiki_page_state(wiki_pages)', 'wiki_page_json(wiki_pages)',
    'wiki_page_save(uuid,uuid,text,text,text,jsonb,text,uuid,integer)', 'wiki_page_verify(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.wiki_page_due(wiki_pages), public.wiki_page_state(wiki_pages), public.wiki_page_json(wiki_pages),
      public.wiki_page_save(uuid, uuid, text, text, text, jsonb, text, uuid, integer), public.wiki_page_verify(uuid, integer) TO pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- wiki_verification_due: a new kind of the alert-rules engine (0342, 0699 pattern). It fires for every page whose
-- re-verification falls within days_before days, once per page and due date. Placeholders: {{page}} (title), {{due}} (the due
-- date), {{days}} (days left). The audience is the System Admins (the page itself shows every owner their own due pages).
-- ---------------------------------------------------------------------------------------------------------------------

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('wiki_verification_due' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''wiki_verification_due'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('wiki_verification_due' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'wiki_verification_due' THEN
    IF p_params - 'days_before' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes days_before.');
    END IF;
    IF coalesce(p_params ->> 'days_before', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days_before')::int BETWEEN 0 AND 365) THEN
      errs := errs || jsonb_build_object('path', '/params/days_before', 'code', 'invalid', 'message', 'days_before is 0 to 365.');
    END IF;
$ins$;
    IF regexp_replace(def, 'ELSE(\\s+errs := errs \\|\\| jsonb_build_object\\(''path'', ''/kind'')', 'X\\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\\s+errs := errs \\|\\| jsonb_build_object\\(''path'', ''/kind'')', ins || 'ELSE\\1');
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('wiki_verification_due' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'wiki_verification_due' THEN
      FOR c IN SELECT w.id, w.title, public.wiki_page_due(w)::date AS due, (public.wiki_page_due(w)::date - d) AS left_days
               FROM public.wiki_pages w
               WHERE public.wiki_page_due(w)::date BETWEEN d AND d + (r.params ->> 'days_before')::int
               ORDER BY w.id LOOP
        t_en := replace(replace(replace(r.title_en, '{{page}}', c.title), '{{due}}', c.due::text), '{{days}}', c.left_days::text);
        t_ar := replace(replace(replace(r.title_ar, '{{page}}', c.title), '{{due}}', c.due::text), '{{days}}', c.left_days::text);
        b_en := replace(replace(replace(r.body_en, '{{page}}', c.title), '{{due}}', c.due::text), '{{days}}', c.left_days::text);
        b_ar := replace(replace(replace(r.body_ar, '{{page}}', c.title), '{{due}}', c.due::text), '{{days}}', c.left_days::text);
        n := n + public.alert_rule_notify(r.id, 'due:' || c.due::text, c.id::text, NULL,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/wiki'), 'library');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\\s*END LOOP;\\s*RETURN n;)', 'X\\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\\s*END LOOP;\\s*RETURN n;)', ins || '\\1');
  END IF;
END $$;

GRANT SELECT ON public.wiki_pages TO pmis_definer;

-- Data reset coverage (0152, 0887/5067 pattern): the pages are Library knowledge, so they go with the documents part.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wiki_pages''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''wiki_pages'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''wiki_pages''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''wiki_pages'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.wiki_pages TO pmis_reset_owner;
