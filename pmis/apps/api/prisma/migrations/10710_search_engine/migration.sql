-- 10710_search_engine (engine package H, search, 2026-12-12): one search engine over registered corpora.
-- Mirror: db/sql/10710_search_engine.sql (kept byte-identical).
--
-- WHAT. The corpus registry and the index every search reads: global search, every list screen,
-- chat (Connect), settings search and mobile register a corpus here and populate index entries
-- through the one upsert door; the query door owns Arabic/English normalisation (search_norm of
-- migration 0099, reused unchanged), LIKE escaping, full-text matching (tsvector, simple config
-- over the normalised text, so Arabic folds the same way), trigram fuzzy matching, ranking
-- (exact prefix, then full-text rank, then similarity, then corpus weight) and the
-- permission/region filter: a corpus is searched only in the regions where the caller holds
-- view on the corpus module (wf_actor_regions, the list-screen rule), an entry with a region is
-- visible only inside it, and a corpus the caller cannot read is left out, never an error.
-- Corpora owned by other packages (chat, mobile, settings screens) are registered here as
-- handoffs: the row, module and scope exist now, the owning package populates entries through
-- search_index_upsert when it lands; this migration edits no other package's branch.
-- Settings group search_engine in the System Values catalogue. Spec:
-- docs/specs/engine-package-h-search-scoring-validation-labels-attachments.md.
SELECT set_config('app.region_ids', '*', true);

-- Shared engine doors (package H): the actor check and the admin write check every engine uses.
CREATE OR REPLACE FUNCTION public.engine_require_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.engine_require_admin(p_reason text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_actor();
BEGIN
  IF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin writes engine configuration.'));
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  RETURN actor;
END $$;

CREATE TABLE public.search_corpora (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 160),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 160),
  module text NOT NULL CHECK (module ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  scope_kind text NOT NULL CHECK (scope_kind IN ('global', 'list', 'chat', 'settings', 'mobile')),
  owner_package text NOT NULL DEFAULT 'search-engine' CHECK (char_length(btrim(owner_package)) BETWEEN 1 AND 80),
  consumer_state text NOT NULL DEFAULT 'registered' CHECK (consumer_state IN ('registered', 'handoff', 'live')),
  weight int NOT NULL DEFAULT 100 CHECK (weight BETWEEN 0 AND 1000),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.search_corpora ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_corpora FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.search_corpora FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.search_corpora FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE TABLE public.search_index_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corpus_key text NOT NULL REFERENCES public.search_corpora (key),
  entity_id text NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 500),
  subtitle text CHECK (subtitle IS NULL OR char_length(subtitle) <= 500),
  href text NOT NULL CHECK (char_length(href) BETWEEN 1 AND 500),
  region_id int,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  norm_text text NOT NULL DEFAULT '',
  tsv tsvector,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (corpus_key, entity_id)
);
ALTER TABLE public.search_index_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_index_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.search_index_entries FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.search_index_entries FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE INDEX search_index_entries_tsv_idx ON public.search_index_entries USING gin (tsv);
CREATE INDEX search_index_entries_trgm_idx ON public.search_index_entries USING gin (norm_text gin_trgm_ops);
CREATE INDEX search_index_entries_region_idx ON public.search_index_entries (region_id);

-- The index text is maintained in one place: normalisation and the tsvector never drift apart.
CREATE OR REPLACE FUNCTION public.search_index_maintain() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.norm_text := public.search_norm(coalesce(NEW.title, '') || ' ' || coalesce(NEW.subtitle, '') || ' ' || coalesce(NEW.body, ''));
  NEW.tsv := to_tsvector('simple', NEW.norm_text);
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER b_search_index_maintain BEFORE INSERT OR UPDATE ON public.search_index_entries
  FOR EACH ROW EXECUTE FUNCTION public.search_index_maintain();

-- The corpora of the system. Chat, settings and mobile rows are handoffs to their owning
-- packages: registered here, populated by the owner through search_index_upsert.
INSERT INTO public.search_corpora (key, label_en, label_ar, module, scope_kind, owner_package, consumer_state, weight) VALUES
  ('global.sites', 'Sites', 'المواقع', 'sites', 'global', 'search-engine', 'registered', 120),
  ('global.documents', 'Documents', 'الوثائق', 'documents', 'global', 'search-engine', 'registered', 110),
  ('global.registers', 'Register records', 'سجلات الريجسترات', 'registers', 'global', 'search-engine', 'registered', 100),
  ('global.tasks', 'Tasks', 'المهام', 'tasks', 'global', 'search-engine', 'registered', 100),
  ('global.people', 'People', 'الأشخاص', 'users', 'global', 'search-engine', 'registered', 90),
  ('global.contractors', 'Contractors', 'المقاولون', 'contractors', 'global', 'search-engine', 'registered', 90),
  ('list.sites', 'Site list', 'قائمة المواقع', 'sites', 'list', 'search-engine', 'registered', 100),
  ('list.documents', 'Document list', 'قائمة الوثائق', 'documents', 'list', 'search-engine', 'registered', 100),
  ('list.registers', 'Register list', 'قائمة الريجسترات', 'registers', 'list', 'search-engine', 'registered', 100),
  ('chat.messages', 'Chat messages', 'رسائل المحادثة', 'connect', 'chat', 'connect', 'handoff', 100),
  ('settings.keys', 'Settings', 'الإعدادات', 'admin.settings', 'settings', 'settings', 'handoff', 100),
  ('mobile.global', 'Mobile search', 'بحث الموبايل', 'sites', 'mobile', 'mobile', 'handoff', 100)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.search_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'search_engine.enabled'), true),
    'fuzzy_enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'search_engine.fuzzy_enabled'), true),
    'max_results', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'search_engine.max_results'), 50),
    'min_query_length', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'search_engine.min_query_length'), 2))
$$;

CREATE OR REPLACE FUNCTION public.search_corpora_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.search_engine_cfg(),
    'can_write', public.app_user_is_system_admin(public.app_actor()),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', c.key, 'label_en', c.label_en, 'label_ar', c.label_ar,
        'module', c.module, 'scope_kind', c.scope_kind, 'owner_package', c.owner_package,
        'consumer_state', c.consumer_state, 'weight', c.weight, 'enabled', c.enabled,
        'entries', (SELECT count(*) FROM public.search_index_entries e WHERE e.corpus_key = c.key))
        ORDER BY c.scope_kind, c.key) FROM public.search_corpora c), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.search_corpus_register(p_key text, p_label_en text, p_label_ar text, p_module text,
  p_scope_kind text, p_owner_package text, p_weight int, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); row public.search_corpora%ROWTYPE;
BEGIN
  INSERT INTO public.search_corpora (key, label_en, label_ar, module, scope_kind, owner_package, weight, enabled, created_by)
  VALUES (lower(btrim(p_key)), btrim(p_label_en), btrim(p_label_ar), lower(btrim(p_module)), p_scope_kind,
          coalesce(nullif(btrim(p_owner_package), ''), 'search-engine'), coalesce(p_weight, 100), coalesce(p_enabled, true), actor)
  ON CONFLICT (key) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, module = EXCLUDED.module,
    scope_kind = EXCLUDED.scope_kind, owner_package = EXCLUDED.owner_package, weight = EXCLUDED.weight,
    enabled = EXCLUDED.enabled, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.log_audit_write('search_corpus_register', 'search_corpus', row.key, NULL,
    jsonb_build_object('module', row.module, 'scope_kind', row.scope_kind, 'enabled', row.enabled), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('key', row.key, 'label_en', row.label_en, 'label_ar', row.label_ar, 'module', row.module,
    'scope_kind', row.scope_kind, 'owner_package', row.owner_package, 'consumer_state', row.consumer_state,
    'weight', row.weight, 'enabled', row.enabled);
END $$;

-- The one index write door. Consumers (global/list/chat/settings/mobile) upsert their entities
-- here; nobody writes search_index_entries directly.
CREATE OR REPLACE FUNCTION public.search_index_upsert(p_corpus_key text, p_entity_id text, p_title text, p_subtitle text,
  p_href text, p_region_id int, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_actor(); row public.search_index_entries%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.search_corpora c WHERE c.key = p_corpus_key AND c.enabled) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No enabled search corpus with that key.'));
  END IF;
  INSERT INTO public.search_index_entries (corpus_key, entity_id, title, subtitle, href, region_id, body, updated_by)
  VALUES (p_corpus_key, p_entity_id, btrim(p_title), nullif(btrim(coalesce(p_subtitle, '')), ''), p_href, p_region_id,
          coalesce(p_body, ''), actor)
  ON CONFLICT (corpus_key, entity_id) DO UPDATE SET title = EXCLUDED.title, subtitle = EXCLUDED.subtitle,
    href = EXCLUDED.href, region_id = EXCLUDED.region_id, body = EXCLUDED.body, updated_by = EXCLUDED.updated_by
  RETURNING * INTO row;
  UPDATE public.search_corpora SET consumer_state = 'live', updated_at = now()
   WHERE key = p_corpus_key AND consumer_state <> 'live';
  RETURN jsonb_build_object('id', row.id, 'corpus_key', row.corpus_key, 'entity_id', row.entity_id, 'updated_at', row.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.search_index_remove(p_corpus_key text, p_entity_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  PERFORM public.engine_require_actor();
  DELETE FROM public.search_index_entries WHERE corpus_key = p_corpus_key AND entity_id = p_entity_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('removed', n);
END $$;

-- The one query door: same query for global and list scope, different corpus set. Ranking and
-- the permission/region filter live here and nowhere else.
CREATE OR REPLACE FUNCTION public.search_engine_query(p_q text, p_corpora text[], p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.search_engine_cfg(); norm text; pat text; lim int; items jsonb := '[]'::jsonb;
  c record; regs int[]; grp jsonb;
BEGIN
  PERFORM public.engine_require_actor();
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The search engine is switched off in Settings.'));
  END IF;
  norm := public.search_norm(btrim(coalesce(p_q, '')));
  IF char_length(norm) < (cfg ->> 'min_query_length')::int OR char_length(norm) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/q', 'code', 'invalid', 'message', 'The query is too short or too long.'))));
  END IF;
  lim := least(greatest(coalesce(p_limit, 10), 1), (cfg ->> 'max_results')::int);
  pat := '%' || replace(replace(replace(norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  FOR c IN SELECT * FROM public.search_corpora
            WHERE enabled AND (p_corpora IS NULL OR cardinality(p_corpora) = 0 OR key = ANY (p_corpora))
            ORDER BY weight DESC, key LOOP
    regs := public.wf_actor_regions(c.module, 'view');
    IF regs IS NOT NULL AND cardinality(regs) = 0 THEN CONTINUE; END IF;
    SELECT coalesce(jsonb_agg(x ORDER BY s.rank DESC, s.title), '[]'::jsonb) INTO grp FROM (
      SELECT jsonb_build_object('corpus_key', e.corpus_key, 'entity_id', e.entity_id, 'title', e.title,
               'subtitle', e.subtitle, 'href', e.href, 'region_id', e.region_id,
               'rank', round((CASE WHEN e.norm_text LIKE replace(pat, '%', '') || '%' ESCAPE '\' THEN 4 ELSE 0 END
                 + ts_rank(e.tsv, plainto_tsquery('simple', norm)) * 2
                 + CASE WHEN (cfg ->> 'fuzzy_enabled')::boolean THEN similarity(e.norm_text, norm) ELSE 0 END
                 + c.weight / 1000.0)::numeric, 4)) AS x,
             (CASE WHEN e.norm_text LIKE replace(pat, '%', '') || '%' ESCAPE '\' THEN 4 ELSE 0 END
                 + ts_rank(e.tsv, plainto_tsquery('simple', norm)) * 2
                 + CASE WHEN (cfg ->> 'fuzzy_enabled')::boolean THEN similarity(e.norm_text, norm) ELSE 0 END
                 + c.weight / 1000.0) AS rank, e.title
        FROM public.search_index_entries e
       WHERE e.corpus_key = c.key
         AND (regs IS NULL OR e.region_id IS NULL OR e.region_id = ANY (regs))
         AND (e.tsv @@ plainto_tsquery('simple', norm)
              OR e.norm_text LIKE pat ESCAPE '\'
              OR ((cfg ->> 'fuzzy_enabled')::boolean AND similarity(e.norm_text, norm) > 0.25))
       ORDER BY rank DESC, e.title LIMIT lim) s;
    IF jsonb_array_length(grp) > 0 THEN
      items := items || jsonb_build_object('corpus_key', c.key, 'label_en', c.label_en, 'label_ar', c.label_ar, 'items', grp);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('q', p_q, 'normalized', norm, 'groups', items);
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "search_engine.enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "search_engine", "key": "search_engine.enabled", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "search_engine.fuzzy_enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "search_engine", "key": "search_engine.fuzzy_enabled", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "search_engine.max_results"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "search_engine", "key": "search_engine.max_results", "kind": "int", "min": 1, "max": 200, "default": 50}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "search_engine.min_query_length"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "search_engine", "key": "search_engine.min_query_length", "kind": "int", "min": 1, "max": 20, "default": 2}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.search_corpora TO pmis_definer;
GRANT SELECT, UPDATE ON public.search_corpora TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.search_index_entries TO pmis_definer;
GRANT SELECT, UPDATE ON public.search_index_entries TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['engine_require_actor()', 'engine_require_admin(text)', 'search_engine_cfg()', 'search_corpora_json()', 'search_corpus_register(text,text,text,text,text,text,int,boolean,text)', 'search_index_upsert(text,text,text,text,text,int,text)', 'search_index_remove(text,text)', 'search_engine_query(text,text[],int)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.engine_require_actor(), public.engine_require_admin(text), public.search_engine_cfg(), public.search_corpora_json(), public.search_corpus_register(text,text,text,text,text,text,int,boolean,text), public.search_index_upsert(text,text,text,text,text,int,text), public.search_index_remove(text,text), public.search_engine_query(text,text[],int) TO pmis_app;
    GRANT SELECT ON public.search_corpora TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.search_corpora FROM pmis_app;
    GRANT SELECT ON public.search_index_entries TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.search_index_entries FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''search_corpora''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' ''search_corpora'',');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''search_index_entries''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''search_index_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('search_index_entries' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''search_index_entries'', ' || marker);
    END IF;
  END LOOP;
END $$;
