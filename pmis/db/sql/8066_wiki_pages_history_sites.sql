-- 8066_wiki_pages_history_sites (FT-08 wiki, contract 0.15.8066): page history, site links, hide, and the Pages settings.
-- Mirror: db/sql/8066_wiki_pages_history_sites.sql (kept byte-identical).
--
-- WHY. The wiki of 4250 keeps only the latest text, cannot link a page to the sites it is about, and deletes are real deletes.
-- An SOP or a site rule needs its earlier text kept, its sites linked (region security applies to that lookup), and a hide that
-- never deletes. The section itself needs a switch and a page size limit, set by a System Admin with a reason and audited.
--
-- WHAT THIS ADDS (and nothing else):
--   1. Setting wiki.pages = {"enabled": true, "max_body": 20000}, guarded like 0402, with wiki_pages_value(), wiki_pages_state()
--      and admin_set_wiki_pages() (System Admin, reason, If-Match, audited as wiki_pages_update).
--   2. wiki_pages.is_active: a page is hidden, never deleted; its sub-pages move up to the top level.
--   3. wiki_page_versions: every save keeps the earlier text (the previous version, who wrote it and when).
--   4. wiki_page_sites: a page links to any number of sites; the API returns only the links to sites the caller can see, and a
--      save keeps the links the caller cannot see.
--   5. wiki_page_save gains the site links and the settings checks (off = 409 invalid_transition, over the size limit = 422), and
--      writing now also needs documents.edit held for all regions (app_can, the 0004 rule for global configuration). The owner /
--      System Admin rule of 4250 and the stale-version 412 stay. wiki_page_hide hides a page under the same rule.
-- Additive. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('wiki.pages', '{"enabled": true, "max_body": 20000}'::jsonb, 'FT-08 (8066): the wiki pages. Changed only through admin_set_wiki_pages.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_wiki_pages ON settings;
DROP TRIGGER IF EXISTS b_settings_wiki_pages_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wiki_pages_delete ON settings;
CREATE TRIGGER b_settings_wiki_pages BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'wiki.pages') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wiki_pages_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'wiki.pages' OR NEW.key = 'wiki.pages') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wiki_pages_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'wiki.pages') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION wiki_pages_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'wiki.pages';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  m := CASE WHEN jsonb_typeof(v -> 'max_body') = 'number' THEN (v ->> 'max_body')::numeric END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'max_body', CASE WHEN m = trunc(m) AND m BETWEEN 1000 AND 100000 THEN m::int ELSE 20000 END);
END $$;

CREATE OR REPLACE FUNCTION wiki_pages_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'wiki.pages';
  RETURN public.wiki_pages_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('wiki.pages'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false),
    'can_write', coalesce(public.app_actor_is_system_admin(), false) OR public.app_can('documents', 'edit'::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION admin_set_wiki_pages(p_enabled boolean, p_max_body integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the Pages settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether Pages is on.'); END IF;
  IF p_max_body IS NULL OR p_max_body NOT BETWEEN 1000 AND 100000 THEN PERFORM public.wfe_err1('/max_body', 'out_of_range', 'Use a value from 1000 to 100000.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'max_body', p_max_body);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('wiki.pages', '{"enabled": true, "max_body": 20000}'::jsonb, 'FT-08 (8066): the wiki pages. Changed only through admin_set_wiki_pages.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'wiki.pages' FOR UPDATE;
  cur := public.wiki_pages_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.wiki_pages_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the Pages settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'wiki.pages';
  res := public.wiki_pages_state();
  PERFORM public.log_audit_write('wiki_pages_update', 'setting', 'wiki.pages', before, clean, btrim(p_reason));
  RETURN res;
END $$;

ALTER TABLE public.wiki_pages ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
-- Who wrote the current text, so a history row can name the author of the version it keeps.
ALTER TABLE public.wiki_pages ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL;
UPDATE public.wiki_pages SET updated_by = created_by WHERE updated_by IS NULL;

CREATE TABLE IF NOT EXISTS public.wiki_page_versions (
  page_id     uuid NOT NULL REFERENCES public.wiki_pages (id) ON UPDATE CASCADE ON DELETE CASCADE,
  version     integer NOT NULL,
  title       text NOT NULL,
  body        jsonb NOT NULL,
  body_text   text NOT NULL,
  changed_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, version)
);

CREATE TABLE IF NOT EXISTS public.wiki_page_sites (
  page_id     uuid NOT NULL REFERENCES public.wiki_pages (id) ON UPDATE CASCADE ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES public.sites (id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (page_id, site_id)
);
CREATE INDEX IF NOT EXISTS wiki_page_sites_site ON public.wiki_page_sites (site_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wiki_page_versions', 'wiki_page_sites'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL)', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('DROP TRIGGER IF EXISTS a_wf_backstop ON %I', t);
    EXECUTE format('CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION public.wf_backstop()', t);
  END LOOP;
END $$;

-- The page with its site links and its history. Site links are filtered by the API (region security); the history is the
-- earlier texts, newest first.
CREATE OR REPLACE FUNCTION public.wiki_page_history(p uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'title', v.title,
      'changed_by', public.wfe_user_ref(v.changed_by),
      'changed_at', to_char(v.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY v.version DESC)
    FROM public.wiki_page_versions v WHERE v.page_id = p), '[]'::jsonb)
$$;

-- Create (p_id null) or save a page. Everything 4250 checked stays (team, title, blocks, slug, ancestry, owner / System
-- Admin, stale version 412); on top: Pages must be on, the text must fit the size limit, the caller needs documents.edit
-- for all regions, an earlier text is kept in wiki_page_versions, and the site links are replaced with the caller's
-- visible list (p_hidden_sites keeps the links the caller cannot see).
DROP FUNCTION IF EXISTS public.wiki_page_save(uuid, uuid, text, text, text, jsonb, text, uuid, integer);
CREATE OR REPLACE FUNCTION public.wiki_page_save(p_id uuid, p_parent uuid, p_team text, p_title text, p_slug text, p_body jsonb, p_body_text text, p_owner uuid, p_version integer, p_site_ids uuid[] DEFAULT NULL, p_hidden_sites uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  w public.wiki_pages%ROWTYPE;
  cfg jsonb := public.wiki_pages_value();
  v_slug text := nullif(btrim(coalesce(p_slug, '')), '');
  v_team text := btrim(coalesce(p_team, ''));
  v_title text := btrim(coalesce(p_title, ''));
  v_body_text text := coalesce(p_body_text, '');
  anc uuid; depth int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Pages is off.'));
  END IF;
  IF NOT public.app_can('documents', 'edit'::"PermissionAction") THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Writing a page needs the permission to edit documents, held for all regions.'));
  END IF;
  IF length(v_team) < 1 OR length(v_team) > 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid_length', 'message', 'Write the team in 1 to 60 characters.'))));
  END IF;
  IF length(v_title) < 1 OR length(v_title) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/title', 'code', 'invalid_length', 'message', 'Write the title in 1 to 120 characters.'))));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'array' OR jsonb_array_length(p_body) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid', 'message', 'The page body is a list of at most 200 blocks.'))));
  END IF;
  IF length(v_body_text) > (cfg ->> 'max_body')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid_length', 'message', 'The page text is over the size limit.'))));
  END IF;
  IF coalesce(cardinality(p_site_ids), 0) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/site_ids', 'code', 'invalid_length', 'message', 'A page links to 200 sites at most.'))));
  END IF;
  IF v_slug IS NULL THEN
    v_slug := btrim(lower(regexp_replace(v_title, '[^a-z0-9]+', '-', 'gi')), '-');
    IF v_slug = '' THEN v_slug := 'page'; END IF;
  END IF;
  IF p_parent IS NOT NULL THEN
    SELECT * INTO w FROM public.wiki_pages WHERE id = p_parent AND is_active;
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
    INSERT INTO public.wiki_pages (parent_id, team, title, slug, body, body_text, owner_id, created_by, updated_by)
      VALUES (p_parent, v_team, v_title, v_slug, p_body, v_body_text, coalesce(p_owner, public.app_actor()), public.app_actor(), public.app_actor())
      RETURNING * INTO w;
  ELSE
    SELECT * INTO w FROM public.wiki_pages WHERE id = p_id AND is_active FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_actor_is_system_admin() AND w.owner_id IS DISTINCT FROM public.app_actor() THEN
      PERFORM public.wf_err('action_forbidden');
    END IF;
    IF p_version IS NOT NULL AND p_version <> w.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The page changed since you read it. Reload and try again.'));
    END IF;
    INSERT INTO public.wiki_page_versions (page_id, version, title, body, body_text, changed_by, changed_at)
      VALUES (w.id, w.version, w.title, w.body, w.body_text, w.updated_by, w.updated_at);
    UPDATE public.wiki_pages
       SET parent_id = p_parent, team = v_team, title = v_title, slug = v_slug, body = p_body, body_text = v_body_text,
           owner_id = coalesce(p_owner, w.owner_id), version = version + 1, updated_by = public.app_actor(), updated_at = now()
     WHERE id = p_id RETURNING * INTO w;
  END IF;
  DELETE FROM public.wiki_page_sites s WHERE s.page_id = w.id AND s.site_id <> ALL (coalesce(p_hidden_sites, '{}'));
  INSERT INTO public.wiki_page_sites (page_id, site_id)
    SELECT w.id, x FROM (SELECT DISTINCT unnest(coalesce(p_site_ids, '{}')) AS x) q ON CONFLICT DO NOTHING;
  RETURN public.wiki_page_json(w);
END $$;

-- "Hide" (never delete). Its sub-pages stay and show at the top level. The same write rule as a save.
CREATE OR REPLACE FUNCTION public.wiki_page_hide(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE w public.wiki_pages%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_can('documents', 'edit'::"PermissionAction") THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Hiding a page needs the permission to edit documents, held for all regions.'));
  END IF;
  SELECT * INTO w FROM public.wiki_pages WHERE id = p_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.app_actor_is_system_admin() AND w.owner_id IS DISTINCT FROM public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  UPDATE public.wiki_pages SET is_active = false, updated_by = public.app_actor(), updated_at = now() WHERE id = w.id;
  UPDATE public.wiki_pages SET parent_id = NULL WHERE parent_id = w.id;
  RETURN jsonb_build_object('id', w.id, 'hidden', true);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.wiki_page_versions TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wiki_page_sites TO pmis_definer;
GRANT SELECT ON public.wiki_page_versions TO pmis_app;
GRANT SELECT ON public.wiki_page_sites TO pmis_app;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wiki_pages_value()', 'wiki_pages_state()', 'admin_set_wiki_pages(boolean,integer,text,integer)',
    'wiki_page_history(uuid)', 'wiki_page_save(uuid,uuid,text,text,text,jsonb,text,uuid,integer,uuid[],uuid[])', 'wiki_page_hide(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.wiki_pages_value(), public.wiki_pages_state(), public.admin_set_wiki_pages(boolean, integer, text, integer),
      public.wiki_page_history(uuid), public.wiki_page_save(uuid, uuid, text, text, text, jsonb, text, uuid, integer, uuid[], uuid[]),
      public.wiki_page_hide(uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152, 0887/5067 pattern): the versions and the site links go with their page in the documents part.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wiki_page_versions''' IN def) = 0 THEN
    IF position('(''wiki_pages'', ''delete'', ''documents'', ''ARRAY[''''documents'''']'')' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the wiki_pages row was not found'; END IF;
    def := replace(def, '(''wiki_pages'', ''delete'', ''documents'', ''ARRAY[''''documents'''']'')',
      '(''wiki_pages'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''), (''wiki_page_versions'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''), (''wiki_page_sites'', ''delete'', ''documents'', ''ARRAY[''''documents'''']'')');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''wiki_page_versions''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ''wiki_pages'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the wiki_pages anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ''wiki_pages'', ',
      '''team_scope_checks'', ''comment_mentions'', ''wiki_pages'', ''wiki_page_versions'', ''wiki_page_sites'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.wiki_page_versions TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.wiki_page_sites TO pmis_reset_owner;
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('library.wiki', 'library', 8066, '8066'),
       ('library.docs', 'library', 8067, '8066')
ON CONFLICT (key) DO NOTHING;
