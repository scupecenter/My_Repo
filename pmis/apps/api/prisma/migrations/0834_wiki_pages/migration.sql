-- 0834: Pages, a wiki for SOPs, site rules and method statements, with links to sites (N-096, C-098). Mirror: apps/api/prisma/migrations/0834_wiki_pages/migration.sql (kept byte-identical).
--
-- Additive. Every signed-in user reads the pages; creating and editing needs documents.edit (an existing permission, nothing is widened). A page links to any number of sites; the
-- API only returns the links to sites the caller can see (region security applies to that lookup). A page is never deleted: "hide" sets is_active = false. Every save keeps
-- the earlier text in wiki_page_versions. The section can be switched off in Settings > Documents > Pages (default on, System Admin, reason, step-up, audited).
--   1. Setting wiki.pages = {"enabled": true, "max_body": 20000}, guarded like 0402, with wiki_pages_value(), wiki_pages_state(), admin_set_wiki_pages().
--   2. wiki_pages, wiki_page_versions, wiki_page_sites (RLS: a signed-in actor reads; writes only through the functions below).
--   3. wiki_list, wiki_get, wiki_save, wiki_hide.
--   4. nav_item_catalogue: the menu key library.pages (default heading library).
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('wiki.pages', '{"enabled": true, "max_body": 20000}'::jsonb, 'N-096 (0834): the Pages wiki. Changed only through admin_set_wiki_pages.', now())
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
  VALUES ('wiki.pages', '{"enabled": true, "max_body": 20000}'::jsonb, 'N-096 (0834): the Pages wiki. Changed only through admin_set_wiki_pages.', now())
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

CREATE TABLE wiki_pages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES wiki_pages(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body        text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  version     integer NOT NULL DEFAULT 1,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX wiki_pages_parent ON wiki_pages (parent_id) WHERE is_active;

CREATE TABLE wiki_page_versions (
  page_id     uuid NOT NULL REFERENCES wiki_pages(id) ON UPDATE CASCADE ON DELETE CASCADE,
  version     integer NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  changed_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, version)
);

CREATE TABLE wiki_page_sites (
  page_id     uuid NOT NULL REFERENCES wiki_pages(id) ON UPDATE CASCADE ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES sites(id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (page_id, site_id)
);
CREATE INDEX wiki_page_sites_site ON wiki_page_sites (site_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wiki_pages', 'wiki_page_versions', 'wiki_page_sites'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL)', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION wiki_page_json(p public.wiki_pages, p_body boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'parent_id', p.parent_id, 'title', p.title, 'version', p.version,
    'updated_at', to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updated_by', public.wfe_user_ref(p.updated_by),
    'site_ids', coalesce((SELECT jsonb_agg(s.site_id ORDER BY s.site_id) FROM public.wiki_page_sites s WHERE s.page_id = p.id), '[]'::jsonb))
    || CASE WHEN p_body THEN jsonb_build_object('body', p.body, 'created_at', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'created_by', public.wfe_user_ref(p.created_by),
         'history', coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'title', v.title, 'changed_by', public.wfe_user_ref(v.changed_by),
            'changed_at', to_char(v.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY v.version DESC) FROM public.wiki_page_versions v WHERE v.page_id = p.id), '[]'::jsonb))
       ELSE '{}'::jsonb END
$$;

-- The active pages, title order, at most 500. p_q matches the title or the text (case-insensitive); p_site keeps the pages linked to that site.
CREATE OR REPLACE FUNCTION wiki_list(p_q text, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE q text := btrim(coalesce(p_q, ''));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF char_length(q) > 100 THEN PERFORM public.sv_fail('validation_failed', 'A search has 100 characters at most.'); END IF;
  RETURN coalesce((SELECT jsonb_agg(public.wiki_page_json(x, false) ORDER BY lower(x.title), x.id)
    FROM (SELECT * FROM public.wiki_pages w WHERE w.is_active
            AND (q = '' OR position(lower(q) IN lower(w.title)) > 0 OR position(lower(q) IN lower(w.body)) > 0)
            AND (p_site IS NULL OR EXISTS (SELECT 1 FROM public.wiki_page_sites s WHERE s.page_id = w.id AND s.site_id = p_site))
            ORDER BY lower(w.title), w.id LIMIT 500) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION wiki_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.wiki_pages%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.wiki_pages w WHERE w.id = p_id AND w.is_active;
  IF p.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The page does not exist.'); END IF;
  RETURN public.wiki_page_json(p, true);
END $$;

-- Create (p_id null) or save a page. An earlier text is kept in wiki_page_versions. p_version is the version the caller read (a different one is a conflict).
-- p_sites: the sites the API found visible to the caller. The API passes the caller's visible links only; links to sites the caller cannot see are kept as they are.
CREATE OR REPLACE FUNCTION wiki_save(p_id uuid, p_parent uuid, p_title text, p_body text, p_sites uuid[], p_hidden_sites uuid[], p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.wiki_pages_value(); t text := btrim(coalesce(p_title, '')); b text := coalesce(p_body, ''); p public.wiki_pages%ROWTYPE; up uuid;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN PERFORM public.sv_fail('invalid_transition', 'Pages is off.'); END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR public.app_can('documents', 'edit'::"PermissionAction")) THEN
    PERFORM public.sv_fail('action_forbidden', 'Writing a page needs the permission to edit documents.');
  END IF;
  IF char_length(t) NOT BETWEEN 1 AND 120 THEN PERFORM public.sv_fail('validation_failed', 'A title has 1 to 120 characters.'); END IF;
  IF char_length(b) > (cfg ->> 'max_body')::int THEN PERFORM public.sv_fail('validation_failed', format('A page has %s characters at most.', cfg ->> 'max_body')); END IF;
  IF coalesce(cardinality(p_sites), 0) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A page links to 200 sites at most.'); END IF;
  IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.wiki_pages w WHERE w.id = p_parent AND w.is_active) THEN
    PERFORM public.sv_fail('validation_failed', 'The parent page does not exist.');
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.wiki_pages (parent_id, title, body, created_by, updated_by) VALUES (p_parent, t, b, a, a) RETURNING * INTO p;
  ELSE
    SELECT * INTO p FROM public.wiki_pages w WHERE w.id = p_id AND w.is_active FOR UPDATE;
    IF p.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The page does not exist.'); END IF;
    IF p_version IS NULL OR p_version <> p.version THEN PERFORM public.sv_fail('precondition_failed', 'The page was changed by someone else. Reload it.'); END IF;
    IF p_parent IS NOT NULL THEN
      up := p_parent;
      WHILE up IS NOT NULL LOOP
        IF up = p.id THEN PERFORM public.sv_fail('validation_failed', 'A page cannot sit under itself.'); END IF;
        SELECT w.parent_id INTO up FROM public.wiki_pages w WHERE w.id = up;
      END LOOP;
    END IF;
    IF p.title = t AND p.body = b AND p.parent_id IS NOT DISTINCT FROM p_parent
       AND coalesce((SELECT array_agg(s.site_id ORDER BY s.site_id) FROM public.wiki_page_sites s WHERE s.page_id = p.id AND s.site_id <> ALL (coalesce(p_hidden_sites, '{}'))), '{}')
           = coalesce((SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(coalesce(p_sites, '{}')) x), '{}') THEN
      PERFORM public.sv_fail('invalid_transition', 'Nothing was changed.');
    END IF;
    INSERT INTO public.wiki_page_versions (page_id, version, title, body, changed_by, changed_at) VALUES (p.id, p.version, p.title, p.body, p.updated_by, p.updated_at);
    UPDATE public.wiki_pages w SET parent_id = p_parent, title = t, body = b, version = w.version + 1, updated_by = a, updated_at = clock_timestamp() WHERE w.id = p.id RETURNING * INTO p;
  END IF;
  DELETE FROM public.wiki_page_sites s WHERE s.page_id = p.id AND s.site_id <> ALL (coalesce(p_hidden_sites, '{}'));
  INSERT INTO public.wiki_page_sites (page_id, site_id) SELECT p.id, x FROM (SELECT DISTINCT unnest(coalesce(p_sites, '{}')) AS x) q ON CONFLICT DO NOTHING;
  RETURN public.wiki_page_json(p, true);
END $$;

-- "Hide" (never delete). Its sub-pages stay and show at the top level.
CREATE OR REPLACE FUNCTION wiki_hide(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); p public.wiki_pages%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR public.app_can('documents', 'edit'::"PermissionAction")) THEN
    PERFORM public.sv_fail('action_forbidden', 'Hiding a page needs the permission to edit documents.');
  END IF;
  SELECT * INTO p FROM public.wiki_pages w WHERE w.id = p_id AND w.is_active FOR UPDATE;
  IF p.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The page does not exist.'); END IF;
  UPDATE public.wiki_pages w SET is_active = false, updated_by = a, updated_at = clock_timestamp() WHERE w.id = p.id RETURNING * INTO p;
  UPDATE public.wiki_pages w SET parent_id = NULL WHERE w.parent_id = p.id;
  RETURN jsonb_build_object('id', p.id, 'hidden', true);
END $$;

DO $$
BEGIN
  ALTER TABLE wiki_pages OWNER TO pmis_definer;
  ALTER TABLE wiki_page_versions OWNER TO pmis_definer;
  ALTER TABLE wiki_page_sites OWNER TO pmis_definer;
  ALTER FUNCTION wiki_pages_value() OWNER TO pmis_definer;
  ALTER FUNCTION wiki_pages_state() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_wiki_pages(boolean, integer, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION wiki_page_json(public.wiki_pages, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION wiki_list(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION wiki_get(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION wiki_save(uuid, uuid, text, text, uuid[], uuid[], integer) OWNER TO pmis_definer;
  ALTER FUNCTION wiki_hide(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION wiki_pages_value(), wiki_pages_state(), admin_set_wiki_pages(boolean, integer, text, integer), wiki_page_json(public.wiki_pages, boolean),
    wiki_list(text, uuid), wiki_get(uuid), wiki_save(uuid, uuid, text, text, uuid[], uuid[], integer), wiki_hide(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION wiki_pages_value(), wiki_pages_state(), admin_set_wiki_pages(boolean, integer, text, integer), wiki_page_json(public.wiki_pages, boolean),
    wiki_list(text, uuid), wiki_get(uuid), wiki_save(uuid, uuid, text, text, uuid[], uuid[], integer), wiki_hide(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON wiki_pages, wiki_page_versions, wiki_page_sites TO pmis_app;
    GRANT EXECUTE ON FUNCTION wiki_pages_state(), admin_set_wiki_pages(boolean, integer, text, integer), wiki_list(text, uuid), wiki_get(uuid),
      wiki_save(uuid, uuid, text, text, uuid[], uuid[], integer), wiki_hide(uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the pages are written content, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wiki_pages''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''wiki_pages'', ''wiki_page_versions'', ''wiki_page_sites''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.wiki_pages, public.wiki_page_versions, public.wiki_page_sites TO pmis_reset_owner;

-- The menu key (Library > Pages), after Forms and Archive.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('library.pages', 'library', 102, '0834')
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('wiki_pages_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'wiki.pages', 'read', 'wiki_pages_state', 'write', 'admin_set_wiki_pages', 'audit', jsonb_build_array('wiki_pages_update')),
        'N-096: the Pages wiki (migration 0834).');
