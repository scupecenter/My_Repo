-- 9933_label_engine (engine package H, labels/i18n, 2026-12-12): one label catalogue.
-- Mirror: db/sql/9933_label_engine.sql (kept byte-identical).
--
-- WHAT. UI strings, entity labels and message templates keyed once and served to web, mobile,
-- Connect, API and DB consumers; the API and DB reference keys for system labels while
-- user-entered bilingual names stay data and resolve through label_entity_name (the one
-- fallback rule: requested locale, then the other, then empty). label_resolve falls back
-- locale -> English -> the key itself, so a missing translation is visible, never blank.
-- Missing-Arabic detection is one query over the catalogue (labels_json reports it).
-- Settings group label_engine. Spec:
-- docs/specs/engine-package-h-search-scoring-validation-labels-attachments.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.label_catalogue (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-zA-Z0-9_.-]{1,159}$'),
  namespace text NOT NULL CHECK (namespace ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  en text NOT NULL CHECK (char_length(btrim(en)) BETWEEN 1 AND 2000),
  ar text NOT NULL DEFAULT '' CHECK (char_length(ar) <= 2000),
  source text NOT NULL DEFAULT 'ui' CHECK (source IN ('ui', 'entity', 'message', 'api', 'db')),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.label_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.label_catalogue FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.label_catalogue FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.label_catalogue FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE INDEX label_catalogue_namespace_idx ON public.label_catalogue (namespace);

INSERT INTO public.label_catalogue (key, namespace, en, ar, source) VALUES
  ('engines.title', 'engines', 'Engines', 'المحركات', 'ui'),
  ('engines.search', 'engines', 'Search', 'البحث', 'ui'),
  ('engines.scoring', 'engines', 'Scoring', 'التسجيل', 'ui'),
  ('engines.validation', 'engines', 'Validation and contracts', 'التحقق والعقود', 'ui'),
  ('engines.labels', 'engines', 'Labels', 'التسميات', 'ui'),
  ('engines.attachments', 'engines', 'Attachments', 'المرفقات', 'ui'),
  ('rag.green', 'rag', 'Green', 'أخضر', 'entity'),
  ('rag.amber', 'rag', 'Amber', 'كهرماني', 'entity'),
  ('rag.red', 'rag', 'Red', 'أحمر', 'entity'),
  ('rag.grey', 'rag', 'No data', 'لا بيانات', 'entity'),
  ('score.band.excellent', 'score', 'Excellent', 'ممتاز', 'entity'),
  ('score.band.good', 'score', 'Good', 'جيد', 'entity'),
  ('score.band.fair', 'score', 'Fair', 'مقبول', 'entity'),
  ('score.band.poor', 'score', 'Poor', 'ضعيف', 'entity'),
  ('attachment.status.quarantined', 'attachment', 'Quarantined', 'قيد الفحص', 'entity'),
  ('attachment.status.ready', 'attachment', 'Ready', 'جاهز', 'entity'),
  ('attachment.status.rejected', 'attachment', 'Rejected', 'مرفوض', 'entity'),
  ('attachment.status.expired', 'attachment', 'Expired', 'منتهي', 'entity'),
  ('attachment.status.legal_hold', 'attachment', 'Legal hold', 'حجز قانوني', 'entity'),
  ('message.validation_failed', 'message', 'The request is not valid.', 'الطلب غير صالح.', 'message'),
  ('message.not_found', 'message', 'Not found.', 'غير موجود.', 'message'),
  ('message.action_forbidden', 'message', 'You cannot do this.', 'لا يمكنك تنفيذ هذا.', 'message')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.label_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'label_engine.enabled'), false),
    'require_arabic', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'label_engine.require_arabic'), false))
$$;

-- The one fallback for user-entered bilingual names (DTOs, exports, notifications, mail).
CREATE OR REPLACE FUNCTION public.label_entity_name(p_name_en text, p_name_ar text, p_locale text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN lower(coalesce(p_locale, 'en')) LIKE 'ar%'
              THEN coalesce(nullif(btrim(coalesce(p_name_ar, '')), ''), nullif(btrim(coalesce(p_name_en, '')), ''), '')
              ELSE coalesce(nullif(btrim(coalesce(p_name_en, '')), ''), nullif(btrim(coalesce(p_name_ar, '')), ''), '') END
$$;

CREATE OR REPLACE FUNCTION public.label_resolve(p_key text, p_locale text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE row public.label_catalogue%ROWTYPE; loc text := CASE WHEN lower(coalesce(p_locale, 'en')) LIKE 'ar%' THEN 'ar' ELSE 'en' END;
BEGIN
  PERFORM public.engine_require_actor();
  IF NOT (public.label_engine_cfg() ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('key', p_key, 'locale', loc, 'text', p_key, 'found', false, 'missing_arabic', loc = 'ar');
  END IF;
  SELECT * INTO row FROM public.label_catalogue WHERE key = p_key AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('key', p_key, 'locale', loc, 'text', p_key, 'found', false, 'missing_arabic', loc = 'ar');
  END IF;
  RETURN jsonb_build_object('key', row.key, 'locale', loc,
    'text', CASE WHEN loc = 'ar' THEN coalesce(nullif(btrim(row.ar), ''), row.en) ELSE row.en END,
    'found', true, 'missing_arabic', btrim(row.ar) = '', 'version', row.version);
END $$;

CREATE OR REPLACE FUNCTION public.label_resolve_batch(p_keys text[], p_locale text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text; items jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.engine_require_actor();
  FOREACH k IN ARRAY coalesce(p_keys, ARRAY[]::text[]) LOOP
    items := items || public.label_resolve(k, p_locale);
  END LOOP;
  RETURN jsonb_build_object('items', items);
END $$;

CREATE OR REPLACE FUNCTION public.labels_json(p_namespace text, p_prefix text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.label_engine_cfg(),
    'can_write', public.app_user_is_system_admin(public.app_actor()),
    'missing_arabic', (SELECT count(*) FROM public.label_catalogue WHERE enabled AND btrim(ar) = ''),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', l.key, 'namespace', l.namespace, 'en', l.en, 'ar', l.ar,
        'source', l.source, 'description', l.description, 'version', l.version, 'enabled', l.enabled,
        'missing_arabic', btrim(l.ar) = '') ORDER BY l.key)
      FROM public.label_catalogue l
      WHERE (p_namespace IS NULL OR l.namespace = p_namespace)
        AND (p_prefix IS NULL OR l.key LIKE replace(replace(replace(p_prefix, '\', '\\'), '%', '\%'), '_', '\_') || '%' ESCAPE '\')), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.label_upsert(p_key text, p_namespace text, p_en text, p_ar text,
  p_source text, p_description text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); cfg jsonb := public.label_engine_cfg();
  row public.label_catalogue%ROWTYPE;
BEGIN
  IF (cfg ->> 'require_arabic')::boolean AND btrim(coalesce(p_ar, '')) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ar', 'code', 'required', 'message', 'Arabic text is required by Settings.'))));
  END IF;
  INSERT INTO public.label_catalogue (key, namespace, en, ar, source, description, updated_by)
  VALUES (btrim(p_key), lower(btrim(p_namespace)), btrim(p_en), coalesce(p_ar, ''),
          coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'ui'), nullif(btrim(coalesce(p_description, '')), ''), actor)
  ON CONFLICT (key) DO UPDATE SET namespace = EXCLUDED.namespace, en = EXCLUDED.en, ar = EXCLUDED.ar,
    source = EXCLUDED.source, description = EXCLUDED.description,
    version = public.label_catalogue.version + 1, updated_by = actor, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.log_audit_write('label_upsert', 'label', row.key, NULL,
    jsonb_build_object('namespace', row.namespace, 'version', row.version), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('key', row.key, 'namespace', row.namespace, 'en', row.en, 'ar', row.ar,
    'source', row.source, 'version', row.version, 'enabled', row.enabled);
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "label_engine.enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "label_engine", "key": "label_engine.enabled", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "label_engine.require_arabic"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "label_engine", "key": "label_engine.require_arabic", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.label_catalogue TO pmis_definer;
GRANT SELECT, UPDATE ON public.label_catalogue TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['label_engine_cfg()', 'label_resolve(text,text)', 'label_resolve_batch(text[],text)', 'labels_json(text,text)', 'label_upsert(text,text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.label_engine_cfg(), public.label_resolve(text,text), public.label_resolve_batch(text[],text), public.labels_json(text,text), public.label_upsert(text,text,text,text,text,text,text) TO pmis_app;
    GRANT SELECT ON public.label_catalogue TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.label_catalogue FROM sham_app, pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''label_catalogue''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' ''label_catalogue'',');
    EXECUTE def;
  END IF;
END $$;

-- Data reset: the Arabic label draft queue (10970) is operational, deleted with the sites part.
-- The classification lives here, not in 10970, because 10970 sorts before the reset anchors exist.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''label_drafts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''label_drafts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''label_drafts''' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''label_drafts'', ' || marker);
    END IF;
  END LOOP;
END $$;
