-- 2730_kb_core: the Knowledge Base (SOP wiki), tables, row security and the doors (N-135, gap study item 9).
-- Mirror: db/sql/2730_kb_core.sql (kept identical to prisma/migrations/2730_kb_core/migration.sql).
-- Depends on 0146 (data_reset_plan()), 0053 (document_files and slots) and 0098 (search_norm()). The module switch (setting knowledge_base.settings,
-- default off) is read here through kb_enabled() and written by 2731.
-- Design decisions below are labelled "Instinct as tech lead": they are the builder's choices, not recorded answers from the owner.
--
--   1. kb_articles: one row per SOP page. Slug, English and Arabic title, summary and body (a small Markdown subset, rendered by the web app without raw
--      HTML), a category, an optional screen link (`route`, an app path such as /sites), an audience (`roles`, role codes; empty = every signed-in user),
--      a state (draft, published, archived) and a version number that is the If-Match tag.
--   2. kb_article_revisions: every save and every state change writes one immutable row (version, snapshot, who, when, reason).
--   3. kb_article_files: an attachment is a link to a file that already exists in the Document Library (document_files). No new file store, no new upload
--      path: the file is downloaded through the existing GET /files/{id}/download, so its region rights, scan state and audit apply unchanged.
--      The article lists a file only to a reader who may read it (app_region_check on the file's slot region).
--   4. Rights (Instinct as tech lead): no new permission key. Reading: every signed-in user, only while the module is on, a published article whose audience
--      holds one of the reader's active roles. Writing: the same right as Library > Forms, System Admin or an all-regions delegate of document_types edit,
--      always with a reason, audited with before and after. The people who hold that right also read drafts and archived pages, and may write while the
--      module is off (to prepare it).
--   5. The tables have no right for pmis_app. Every read and write goes through the functions below (SECURITY DEFINER, owner pmis_definer, EXECUTE
--      revoked from PUBLIC and granted to pmis_app).
--   6. Data reset coverage: the three tables are KEEP (written procedures are configuration, not site data); data_reset_plan() is patched in place.
-- Idempotent: a second run changes nothing.

CREATE TABLE IF NOT EXISTS kb_articles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$'),
  title_en     text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar     text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  summary_en   text CHECK (summary_en IS NULL OR char_length(summary_en) <= 500),
  summary_ar   text CHECK (summary_ar IS NULL OR char_length(summary_ar) <= 500),
  body_en      text NOT NULL DEFAULT '' CHECK (char_length(body_en) <= 100000),
  body_ar      text CHECK (body_ar IS NULL OR char_length(body_ar) <= 100000),
  category     text NOT NULL DEFAULT 'general' CHECK (category ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  route        text CHECK (route IS NULL OR route ~ '^/[A-Za-z0-9/_-]{0,198}$'),
  roles        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(roles) <= 40),
  sort         integer NOT NULL DEFAULT 0 CHECK (sort BETWEEN 0 AND 100000),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by   uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid NOT NULL REFERENCES users (id),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
COMMENT ON TABLE kb_articles IS '2730 (N-135): the SOP pages of the Knowledge Base. Configuration (KEEP in the data reset). Written only by kb_save, kb_set_status, kb_file_attach and kb_file_detach; read only by kb_list, kb_get and kb_search.';
CREATE INDEX IF NOT EXISTS kb_articles_route_idx ON kb_articles (route) WHERE route IS NOT NULL;
CREATE INDEX IF NOT EXISTS kb_articles_status_idx ON kb_articles (status, category, sort);

CREATE TABLE IF NOT EXISTS kb_article_revisions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES kb_articles (id) ON DELETE CASCADE,
  version    integer NOT NULL,
  action     text NOT NULL CHECK (action IN ('create', 'edit', 'publish', 'unpublish', 'archive', 'restore', 'attach', 'detach')),
  snapshot   jsonb NOT NULL,
  reason     text NOT NULL,
  by_user    uuid NOT NULL REFERENCES users (id),
  at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (article_id, version, action)
);
COMMENT ON TABLE kb_article_revisions IS '2730 (N-135): one immutable row per change of a Knowledge Base page (the page as it was saved, who, when, why).';

CREATE TABLE IF NOT EXISTS kb_article_files (
  article_id uuid NOT NULL REFERENCES kb_articles (id) ON DELETE CASCADE,
  file_id    uuid NOT NULL REFERENCES document_files (id) ON DELETE RESTRICT,
  position   integer NOT NULL DEFAULT 0,
  added_by   uuid NOT NULL REFERENCES users (id),
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (article_id, file_id)
);
COMMENT ON TABLE kb_article_files IS '2730 (N-135): a Knowledge Base page links to files of the Document Library; the file itself is read through the existing download route.';
CREATE INDEX IF NOT EXISTS kb_article_files_file_idx ON kb_article_files (file_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kb_articles', 'kb_article_revisions', 'kb_article_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
      EXECUTE format('REVOKE ALL ON %I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON %I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT ON users, roles, user_role_assignments, document_files, document_slots, settings TO pmis_definer;

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------------------------------------------------
-- The module switch: off unless the setting says exactly {"enabled": true}.
CREATE OR REPLACE FUNCTION kb_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s.value #>> '{enabled}' = 'true' FROM public.settings s WHERE s.key = 'knowledge_base.settings'), false)
$$;

-- The writers of the Knowledge Base: the Library > Forms right (document_types edit, all regions).
CREATE OR REPLACE FUNCTION kb_is_editor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL
     AND public.app_actor_is_admin('document_types', 'edit') AND public.app_actor_region_filter('document_types', 'edit') IS NULL
$$;

CREATE OR REPLACE FUNCTION kb_actor_roles() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT r.code), ARRAY[]::text[])
  FROM public.user_role_assignments a JOIN public.roles r ON r.id = a.role_id
  WHERE a.user_id = public.app_actor() AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
$$;

-- May the signed-in user read this page? An editor always; anyone else only a published page of an audience that holds one of their roles, with the module on.
CREATE OR REPLACE FUNCTION kb_can_read(p_status text, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND (
    public.kb_is_editor()
    OR (public.kb_enabled() AND p_status = 'published' AND (cardinality(p_roles) = 0 OR p_roles && public.kb_actor_roles())))
$$;

CREATE OR REPLACE FUNCTION kb_files_json(p_article uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', f.id, 'name', f.original_name, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes,
                                               'added_at', kf.added_at) ORDER BY kf.position, kf.added_at, f.original_name), '[]'::jsonb)
  FROM public.kb_article_files kf
  JOIN public.document_files f ON f.id = kf.file_id AND f.withdrawn_at IS NULL
  JOIN public.document_slots s ON s.id = f.slot_id
  WHERE kf.article_id = p_article AND public.app_region_check(s.region_id)
$$;

CREATE OR REPLACE FUNCTION kb_article_json(p_id uuid, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
      'id', a.id, 'slug', a.slug, 'title_en', a.title_en, 'title_ar', a.title_ar, 'summary_en', a.summary_en, 'summary_ar', a.summary_ar,
      'category', a.category, 'route', a.route, 'roles', to_jsonb(a.roles), 'sort', a.sort, 'status', a.status, 'version', a.version,
      'created_by', public.wfe_user_ref(a.created_by), 'created_at', a.created_at,
      'updated_by', public.wfe_user_ref(a.updated_by), 'updated_at', a.updated_at, 'published_at', a.published_at,
      'file_count', (SELECT count(*) FROM jsonb_array_elements(public.kb_files_json(a.id))))
    || CASE WHEN p_full THEN jsonb_build_object('body_en', a.body_en, 'body_ar', a.body_ar, 'files', public.kb_files_json(a.id)) ELSE '{}'::jsonb END
  FROM public.kb_articles a WHERE a.id = p_id
$$;

CREATE OR REPLACE FUNCTION kb_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(a) - 'created_by' - 'created_at' - 'updated_by' - 'updated_at' FROM public.kb_articles a WHERE a.id = p_id
$$;

CREATE OR REPLACE FUNCTION kb_revise(p_id uuid, p_action text, p_reason text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.kb_article_revisions (article_id, version, action, snapshot, reason, by_user)
  SELECT a.id, a.version, p_action, public.kb_snapshot(a.id) || jsonb_build_object('files', (SELECT coalesce(jsonb_agg(kf.file_id ORDER BY kf.position, kf.added_at), '[]'::jsonb)
           FROM public.kb_article_files kf WHERE kf.article_id = a.id)), btrim(p_reason), public.app_actor()
  FROM public.kb_articles a WHERE a.id = p_id
$$;

-- Field checks of a save: every message names the path of the body field it belongs to.
CREATE OR REPLACE FUNCTION kb_check_payload(p jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; v jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('slug', 'title_en', 'title_ar', 'summary_en', 'summary_ar', 'body_en', 'body_ar', 'category', 'route', 'roles', 'sort') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not part of a page.');
    END IF;
  END LOOP;
  IF p ? 'slug' AND (jsonb_typeof(p -> 'slug') <> 'string' OR (p ->> 'slug') !~ '^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$') THEN
    errs := errs || public.reg_err_item('/slug', 'invalid', 'Lower-case letters, digits and dashes, 3 to 80 characters.');
  END IF;
  IF p ? 'title_en' AND (jsonb_typeof(p -> 'title_en') <> 'string' OR char_length(btrim(p ->> 'title_en')) NOT BETWEEN 1 AND 200) THEN
    errs := errs || public.reg_err_item('/title_en', 'invalid', 'A title of 1 to 200 characters.');
  END IF;
  FOREACH k IN ARRAY ARRAY['title_ar', 'summary_en', 'summary_ar', 'route', 'body_ar'] LOOP
    IF p ? k AND jsonb_typeof(p -> k) NOT IN ('string', 'null') THEN errs := errs || public.reg_err_item('/' || k, 'invalid', 'Text or empty.'); END IF;
  END LOOP;
  IF p ? 'body_en' AND jsonb_typeof(p -> 'body_en') <> 'string' THEN errs := errs || public.reg_err_item('/body_en', 'invalid', 'Text.'); END IF;
  IF jsonb_typeof(p -> 'title_ar') = 'string' AND char_length(p ->> 'title_ar') > 200 THEN errs := errs || public.reg_err_item('/title_ar', 'too_long', 'At most 200 characters.'); END IF;
  FOREACH k IN ARRAY ARRAY['summary_en', 'summary_ar'] LOOP
    IF jsonb_typeof(p -> k) = 'string' AND char_length(p ->> k) > 500 THEN errs := errs || public.reg_err_item('/' || k, 'too_long', 'At most 500 characters.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['body_en', 'body_ar'] LOOP
    IF jsonb_typeof(p -> k) = 'string' AND char_length(p ->> k) > 100000 THEN errs := errs || public.reg_err_item('/' || k, 'too_long', 'At most 100000 characters.'); END IF;
  END LOOP;
  IF p ? 'category' AND (jsonb_typeof(p -> 'category') <> 'string' OR (p ->> 'category') !~ '^[a-z0-9][a-z0-9_-]{0,39}$') THEN
    errs := errs || public.reg_err_item('/category', 'invalid', 'Lower-case letters, digits, dash and underscore, up to 40 characters.');
  END IF;
  IF jsonb_typeof(p -> 'route') = 'string' AND (p ->> 'route') !~ '^/[A-Za-z0-9/_-]{0,198}$' THEN
    errs := errs || public.reg_err_item('/route', 'invalid', 'An app path that starts with a slash, such as /sites.');
  END IF;
  IF p ? 'sort' AND (jsonb_typeof(p -> 'sort') <> 'number' OR (p ->> 'sort') !~ '^[0-9]{1,6}$' OR (p ->> 'sort')::int > 100000) THEN
    errs := errs || public.reg_err_item('/sort', 'out_of_range', 'A whole number from 0 to 100000.');
  END IF;
  IF p ? 'roles' THEN
    IF jsonb_typeof(p -> 'roles') <> 'array' OR jsonb_array_length(p -> 'roles') > 40 THEN
      errs := errs || public.reg_err_item('/roles', 'invalid', 'A list of up to 40 role codes.');
    ELSE
      FOR v IN SELECT * FROM jsonb_array_elements(p -> 'roles') LOOP
        IF jsonb_typeof(v) <> 'string' OR NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = v #>> '{}') THEN
          errs := errs || public.reg_err_item('/roles', 'unknown_role', 'Unknown role code: ' || coalesce(v #>> '{}', ''));
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Readers
-- ---------------------------------------------------------------------------------------------------------------------
-- The pages the signed-in user may read. p_q: text in the title, summary or body (either language), p_route: pages linked to a screen (the longest
-- matching path first), p_category, p_status (editors only; others always see published). Titles and summaries only, never the body.
CREATE OR REPLACE FUNCTION kb_list(p_q text DEFAULT NULL, p_route text DEFAULT NULL, p_category text DEFAULT NULL, p_status text DEFAULT NULL,
                                   p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ed boolean; n text; items jsonb; cats jsonb; lim integer := least(greatest(coalesce(p_limit, 100), 1), 200);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  ed := public.kb_is_editor();
  n := nullif(public.search_norm(btrim(coalesce(p_q, ''))), '');
  WITH v AS (
    SELECT a.id, a.category, a.sort, a.title_en, a.updated_at,
           CASE WHEN p_route IS NOT NULL AND a.route IS NOT NULL AND (p_route = a.route OR left(p_route, char_length(a.route) + 1) = a.route || '/') THEN char_length(a.route) ELSE 0 END AS rl
    FROM public.kb_articles a
    WHERE public.kb_can_read(a.status, a.roles)
      AND (p_status IS NULL OR NOT ed OR a.status = p_status)
      AND (p_category IS NULL OR a.category = p_category)
      AND (p_route IS NULL OR (a.route IS NOT NULL AND (p_route = a.route OR left(p_route, char_length(a.route) + 1) = a.route || '/')))
      AND (n IS NULL OR public.search_norm(a.title_en || ' ' || coalesce(a.title_ar, '') || ' ' || coalesce(a.summary_en, '') || ' ' || coalesce(a.summary_ar, '') || ' '
                                           || a.body_en || ' ' || coalesce(a.body_ar, '')) LIKE '%' || replace(replace(replace(n, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  )
  SELECT coalesce(jsonb_agg(public.kb_article_json(id, false) ORDER BY rl DESC, sort, title_en, id), '[]'::jsonb) INTO items
  FROM (SELECT * FROM v ORDER BY rl DESC, sort, title_en, id LIMIT lim) q;
  SELECT coalesce(jsonb_agg(DISTINCT a.category ORDER BY a.category), '[]'::jsonb) INTO cats FROM public.kb_articles a WHERE public.kb_can_read(a.status, a.roles);
  RETURN jsonb_build_object('enabled', public.kb_enabled(), 'can_edit', ed, 'categories', cats, 'items', items);
END $$;

-- One page, with its body and the files the reader may read. An unreadable or unknown page is the same answer (not_found).
CREATE OR REPLACE FUNCTION kb_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id;
  IF NOT FOUND OR NOT public.kb_can_read(a.status, a.roles) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.kb_article_json(a.id, true) || jsonb_build_object('can_edit', public.kb_is_editor());
END $$;

CREATE OR REPLACE FUNCTION kb_revisions(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'action', r.action, 'reason', r.reason, 'by', public.wfe_user_ref(r.by_user), 'at', r.at,
                                                       'title_en', r.snapshot ->> 'title_en', 'status', r.snapshot ->> 'status') ORDER BY r.at DESC, r.id)
                   FROM public.kb_article_revisions r WHERE r.article_id = p_id), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Doors (editors only; reason, If-Match on a change, audited with before and after)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION kb_save(p_id uuid, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; nid uuid; before jsonb; rl text[];
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.kb_check_payload(p_body);
  IF p_body ? 'roles' THEN SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::text[]) INTO rl FROM jsonb_array_elements_text(p_body -> 'roles') x; END IF;
  IF p_id IS NULL THEN
    IF NOT (p_body ? 'slug' AND p_body ? 'title_en') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title_en', 'required', 'A new page needs a slug and an English title.')));
    END IF;
    IF EXISTS (SELECT 1 FROM public.kb_articles WHERE slug = p_body ->> 'slug') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/slug', 'duplicate', 'Another page already uses this slug.')));
    END IF;
    INSERT INTO public.kb_articles (slug, title_en, title_ar, summary_en, summary_ar, body_en, body_ar, category, route, roles, sort, created_by, updated_by)
    VALUES (p_body ->> 'slug', btrim(p_body ->> 'title_en'), nullif(btrim(p_body ->> 'title_ar'), ''), nullif(btrim(p_body ->> 'summary_en'), ''), nullif(btrim(p_body ->> 'summary_ar'), ''),
            coalesce(p_body ->> 'body_en', ''), nullif(p_body ->> 'body_ar', ''), coalesce(p_body ->> 'category', 'general'), nullif(p_body ->> 'route', ''),
            coalesce(rl, ARRAY[]::text[]), coalesce((p_body ->> 'sort')::int, 0), public.app_actor(), public.app_actor())
    RETURNING id INTO nid;
    PERFORM public.kb_revise(nid, 'create', p_reason);
    PERFORM public.log_audit_write('kb_article_create', 'kb_article', nid::text, NULL, public.kb_snapshot(nid), btrim(p_reason));
    RETURN public.kb_get(nid);
  END IF;
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body ? 'slug' AND (p_body ->> 'slug') <> a.slug AND EXISTS (SELECT 1 FROM public.kb_articles WHERE slug = p_body ->> 'slug') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/slug', 'duplicate', 'Another page already uses this slug.')));
  END IF;
  before := public.kb_snapshot(a.id);
  UPDATE public.kb_articles SET
    slug = coalesce(p_body ->> 'slug', slug),
    title_en = CASE WHEN p_body ? 'title_en' THEN btrim(p_body ->> 'title_en') ELSE title_en END,
    title_ar = CASE WHEN p_body ? 'title_ar' THEN nullif(btrim(p_body ->> 'title_ar'), '') ELSE title_ar END,
    summary_en = CASE WHEN p_body ? 'summary_en' THEN nullif(btrim(p_body ->> 'summary_en'), '') ELSE summary_en END,
    summary_ar = CASE WHEN p_body ? 'summary_ar' THEN nullif(btrim(p_body ->> 'summary_ar'), '') ELSE summary_ar END,
    body_en = CASE WHEN p_body ? 'body_en' THEN p_body ->> 'body_en' ELSE body_en END,
    body_ar = CASE WHEN p_body ? 'body_ar' THEN nullif(p_body ->> 'body_ar', '') ELSE body_ar END,
    category = coalesce(p_body ->> 'category', category),
    route = CASE WHEN p_body ? 'route' THEN nullif(p_body ->> 'route', '') ELSE route END,
    roles = CASE WHEN p_body ? 'roles' THEN rl ELSE roles END,
    sort = coalesce((p_body ->> 'sort')::int, sort),
    version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = a.id;
  IF public.kb_snapshot(a.id) - 'version' = before - 'version' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed.'));
  END IF;
  PERFORM public.kb_revise(a.id, 'edit', p_reason);
  PERFORM public.log_audit_write('kb_article_update', 'kb_article', a.id::text, before, public.kb_snapshot(a.id), btrim(p_reason));
  RETURN public.kb_get(a.id);
END $$;

-- draft -> published, published -> draft (unpublish), draft or published -> archived, archived -> draft (restore).
CREATE OR REPLACE FUNCTION kb_set_status(p_id uuid, p_status text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; before jsonb; act text;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status IS NULL OR p_status NOT IN ('draft', 'published', 'archived') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'draft, published or archived.')));
  END IF;
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF a.status = p_status THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The page is already ' || p_status || '.')); END IF;
  IF p_status = 'published' AND a.status = 'archived' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Restore an archived page to draft before publishing it.'));
  END IF;
  IF p_status = 'published' AND btrim(a.body_en) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/body_en', 'required', 'A published page needs an English body.')));
  END IF;
  act := CASE WHEN p_status = 'published' THEN 'publish' WHEN p_status = 'archived' THEN 'archive' WHEN a.status = 'archived' THEN 'restore' ELSE 'unpublish' END;
  before := public.kb_snapshot(a.id);
  UPDATE public.kb_articles SET status = p_status, version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp(),
         published_at = CASE WHEN p_status = 'published' THEN clock_timestamp() ELSE published_at END
  WHERE id = a.id;
  PERFORM public.kb_revise(a.id, act, p_reason);
  PERFORM public.log_audit_write('kb_article_' || act, 'kb_article', a.id::text, before, public.kb_snapshot(a.id), btrim(p_reason));
  RETURN public.kb_get(a.id);
END $$;

CREATE OR REPLACE FUNCTION kb_file_attach(p_id uuid, p_file uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; before jsonb; n integer;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id
                 WHERE f.id = p_file AND f.withdrawn_at IS NULL AND public.app_region_check(s.region_id)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file_id', 'unknown_file', 'No readable file of the Document Library has this id.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.kb_article_files WHERE article_id = a.id AND file_id = p_file) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The file is already attached.'));
  END IF;
  SELECT count(*) INTO n FROM public.kb_article_files WHERE article_id = a.id;
  IF n >= 30 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file_id', 'too_many', 'At most 30 files per page.'))); END IF;
  before := public.kb_snapshot(a.id);
  INSERT INTO public.kb_article_files (article_id, file_id, position, added_by) VALUES (a.id, p_file, n, public.app_actor());
  UPDATE public.kb_articles SET version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = a.id;
  PERFORM public.kb_revise(a.id, 'attach', p_reason);
  PERFORM public.log_audit_write('kb_article_attach', 'kb_article', a.id::text, before, public.kb_snapshot(a.id) || jsonb_build_object('file_id', p_file), btrim(p_reason));
  RETURN public.kb_get(a.id);
END $$;

CREATE OR REPLACE FUNCTION kb_file_detach(p_id uuid, p_file uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_article_files WHERE article_id = a.id AND file_id = p_file) THEN PERFORM public.wf_err('not_found'); END IF;
  before := public.kb_snapshot(a.id) || jsonb_build_object('file_id', p_file);
  DELETE FROM public.kb_article_files WHERE article_id = a.id AND file_id = p_file;
  UPDATE public.kb_articles SET version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = a.id;
  PERFORM public.kb_revise(a.id, 'detach', p_reason);
  PERFORM public.log_audit_write('kb_article_detach', 'kb_article', a.id::text, before, public.kb_snapshot(a.id), btrim(p_reason));
  RETURN public.kb_get(a.id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and grants: the readers and the doors to pmis_app; the helpers stay internal
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['kb_enabled', 'kb_is_editor', 'kb_actor_roles', 'kb_can_read', 'kb_files_json', 'kb_article_json', 'kb_snapshot', 'kb_revise',
             'kb_check_payload', 'kb_list', 'kb_get', 'kb_revisions', 'kb_save', 'kb_set_status', 'kb_file_attach', 'kb_file_detach'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF f.proname = ANY (ARRAY['kb_list', 'kb_get', 'kb_revisions', 'kb_save', 'kb_set_status', 'kb_file_attach', 'kb_file_detach']) AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: KEEP, next to library_form_templates. data_reset_plan() is patched in place (the 0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''kb_articles''' IN def) = 0 THEN
    IF position('''library_form_templates'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor library_form_templates was not found'; END IF;
    EXECUTE replace(def, '''library_form_templates'',', '''library_form_templates'', ''kb_articles'', ''kb_article_revisions'', ''kb_article_files'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.kb_articles, public.kb_article_revisions, public.kb_article_files TO pmis_reset_owner;
