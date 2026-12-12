-- 10712_contract_engine (engine package H, validation/contract, 2026-12-12): schemas declared once.
-- Mirror: db/sql/10712_contract_engine.sql (kept byte-identical).
--
-- WHAT. The contract registry: a schema is declared once as a field list (name, type, required,
-- enum, range, length, pattern) and this engine generates the three artefacts that used to be
-- hand-copied -- the OpenAPI fragment, the database CHECK expression for enum/range fields, and
-- the enum list -- while contract_validate applies the same rules at runtime for API, web,
-- mobile, Connect, import rows and form answers. The shared package pmis/packages/contracts
-- carries the same definitions and generators for the clients; the registry here is the runtime
-- truth and every save is versioned and audited. Database CHECKs stay the last-line defence,
-- generated from here, never hand-duplicated. Settings group contract_engine. Spec:
-- docs/specs/engine-package-h-search-scoring-validation-labels-attachments.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.contract_schemas (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.-]{1,119}$'),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND jsonb_typeof(definition -> 'fields') = 'array'),
  openapi_fragment text NOT NULL DEFAULT '',
  db_check_sql text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.contract_schemas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contract_schemas FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.contract_schemas FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.contract_schemas FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE TABLE public.contract_schema_versions (
  key text NOT NULL REFERENCES public.contract_schemas (key),
  version int NOT NULL CHECK (version >= 1),
  definition jsonb NOT NULL,
  reason text NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, version)
);
ALTER TABLE public.contract_schema_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contract_schema_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.contract_schema_versions FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.contract_schema_versions FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- Generate the OpenAPI fragment and the CHECK expression from one field list.
CREATE OR REPLACE FUNCTION public.contract_artifacts(p_key text, p_title text, p_definition jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE f jsonb; oa text; checks text := ''; enums jsonb := '{}'::jsonb; line text;
BEGIN
  oa := '    ' || initcap(replace(replace(p_key, '.', ' '), '_', ' ')) || E':\n      type: object\n      additionalProperties: false\n';
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_definition -> 'fields') x WHERE coalesce((x ->> 'required')::boolean, false)) THEN
    oa := oa || '      required: [' || (SELECT string_agg(x ->> 'name', ', ') FROM jsonb_array_elements(p_definition -> 'fields') x
      WHERE coalesce((x ->> 'required')::boolean, false)) || E']\n';
  END IF;
  oa := oa || E'      properties:\n';
  FOR f IN SELECT value FROM jsonb_array_elements(p_definition -> 'fields') LOOP
    line := '        ' || (f ->> 'name') || ': { type: ' ||
      CASE f ->> 'type' WHEN 'int' THEN 'integer' WHEN 'number' THEN 'number' WHEN 'bool' THEN 'boolean'
           WHEN 'array' THEN 'array' WHEN 'object' THEN 'object' ELSE 'string' END;
    IF f ? 'enum' THEN
      line := line || ', enum: [' || (SELECT string_agg(e, ', ') FROM jsonb_array_elements_text(f -> 'enum') e) || ']';
      enums := enums || jsonb_build_object(f ->> 'name', f -> 'enum');
      checks := checks || CASE WHEN checks = '' THEN '' ELSE ' AND ' END || (f ->> 'name') || ' IN (' ||
        (SELECT string_agg(quote_literal(e), ', ') FROM jsonb_array_elements_text(f -> 'enum') e) || ')';
    END IF;
    IF f ? 'min' THEN
      line := line || ', minimum: ' || (f ->> 'min');
      checks := checks || CASE WHEN checks = '' THEN '' ELSE ' AND ' END || (f ->> 'name') || ' >= ' || (f ->> 'min');
    END IF;
    IF f ? 'max' THEN
      line := line || ', maximum: ' || (f ->> 'max');
      checks := checks || CASE WHEN checks = '' THEN '' ELSE ' AND ' END || (f ->> 'name') || ' <= ' || (f ->> 'max');
    END IF;
    IF f ? 'min_length' THEN line := line || ', minLength: ' || (f ->> 'min_length'); END IF;
    IF f ? 'max_length' THEN line := line || ', maxLength: ' || (f ->> 'max_length'); END IF;
    IF f ? 'pattern' THEN line := line || ', pattern: ' || quote_literal(f ->> 'pattern'); END IF;
    oa := oa || line || E' }\n';
  END LOOP;
  RETURN jsonb_build_object('openapi_fragment', oa,
    'db_check_sql', CASE WHEN checks = '' THEN '' ELSE 'CHECK (' || checks || ')' END, 'enums', enums);
END $$;

CREATE OR REPLACE FUNCTION public.contract_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'contract_engine.enabled'), true),
    'strict_unknown_fields', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'contract_engine.strict_unknown_fields'), true))
$$;

CREATE OR REPLACE FUNCTION public.contract_schema_save(p_key text, p_title text, p_definition jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); k text := lower(btrim(coalesce(p_key, '')));
  art jsonb; row public.contract_schemas%ROWTYPE; f jsonb;
BEGIN
  IF k !~ '^[a-z][a-z0-9_.-]{1,119}$' OR jsonb_typeof(p_definition) <> 'object'
     OR jsonb_typeof(p_definition -> 'fields') <> 'array' OR jsonb_array_length(p_definition -> 'fields') = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/definition', 'code', 'invalid', 'message', 'A key and a definition with at least one field.'))));
  END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_definition -> 'fields') LOOP
    IF coalesce(f ->> 'name', '') !~ '^[a-z][a-z0-9_]{0,79}$'
       OR coalesce(f ->> 'type', '') NOT IN ('string', 'int', 'number', 'bool', 'array', 'object') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/definition/fields', 'code', 'invalid', 'message', 'Every field needs a name and a known type.'))));
    END IF;
  END LOOP;
  art := public.contract_artifacts(k, p_title, p_definition);
  INSERT INTO public.contract_schemas (key, title, definition, openapi_fragment, db_check_sql, updated_by)
  VALUES (k, btrim(p_title), p_definition, art ->> 'openapi_fragment', art ->> 'db_check_sql', actor)
  ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title, definition = EXCLUDED.definition,
    openapi_fragment = EXCLUDED.openapi_fragment, db_check_sql = EXCLUDED.db_check_sql,
    version = public.contract_schemas.version + 1, updated_by = actor, updated_at = now()
  RETURNING * INTO row;
  INSERT INTO public.contract_schema_versions (key, version, definition, reason, created_by)
  VALUES (k, row.version, p_definition, btrim(p_reason), actor) ON CONFLICT (key, version) DO NOTHING;
  PERFORM public.log_audit_write('contract_schema_save', 'contract_schema', k, NULL,
    jsonb_build_object('version', row.version), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('key', row.key, 'title', row.title, 'version', row.version, 'definition', row.definition,
    'openapi_fragment', row.openapi_fragment, 'db_check_sql', row.db_check_sql, 'enums', art -> 'enums', 'enabled', row.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.contract_schemas_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.contract_engine_cfg(),
    'can_write', public.app_user_is_system_admin(public.app_actor()),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', s.key, 'title', s.title, 'version', s.version,
        'definition', s.definition, 'openapi_fragment', s.openapi_fragment, 'db_check_sql', s.db_check_sql,
        'enabled', s.enabled, 'updated_at', s.updated_at) ORDER BY s.key) FROM public.contract_schemas s), '[]'::jsonb));
END $$;

-- The runtime validator every layer shares: same errors, same codes, wherever it runs.
CREATE OR REPLACE FUNCTION public.contract_validate(p_key text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.contract_engine_cfg(); s public.contract_schemas%ROWTYPE;
  errors jsonb := '[]'::jsonb; f jsonb; val jsonb; known text[];
BEGIN
  PERFORM public.engine_require_actor();
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The contract engine is switched off in Settings.'));
  END IF;
  SELECT * INTO s FROM public.contract_schemas WHERE key = p_key AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No enabled contract schema with that key.')); END IF;
  IF jsonb_typeof(coalesce(p_payload, 'null'::jsonb)) <> 'object' THEN
    RETURN jsonb_build_object('valid', false, 'errors', jsonb_build_array(
      jsonb_build_object('path', '/', 'code', 'invalid_type', 'message', 'An object is required.')));
  END IF;
  SELECT array_agg(x ->> 'name') INTO known FROM jsonb_array_elements(s.definition -> 'fields') x;
  FOR f IN SELECT value FROM jsonb_array_elements(s.definition -> 'fields') LOOP
    val := p_payload -> (f ->> 'name');
    IF val IS NULL OR val = 'null'::jsonb THEN
      IF coalesce((f ->> 'required')::boolean, false) THEN
        errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'required', 'message', 'This field is required.');
      END IF;
      CONTINUE;
    END IF;
    IF (f ->> 'type' = 'string' AND jsonb_typeof(val) <> 'string')
       OR (f ->> 'type' = 'bool' AND jsonb_typeof(val) <> 'boolean')
       OR (f ->> 'type' = 'array' AND jsonb_typeof(val) <> 'array')
       OR (f ->> 'type' = 'object' AND jsonb_typeof(val) <> 'object')
       OR (f ->> 'type' IN ('int', 'number') AND jsonb_typeof(val) <> 'number')
       OR (f ->> 'type' = 'int' AND (val #>> '{}')::numeric <> trunc((val #>> '{}')::numeric)) THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'invalid_type', 'message', 'Expected ' || (f ->> 'type') || '.');
      CONTINUE;
    END IF;
    IF f ? 'enum' AND NOT (f -> 'enum' @> jsonb_build_array(val #>> '{}')) THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'invalid_enum_value', 'message', 'Not one of the allowed values.');
    END IF;
    IF f ? 'min' AND jsonb_typeof(val) = 'number' AND (val #>> '{}')::numeric < (f ->> 'min')::numeric THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'too_small', 'message', 'Below the minimum.');
    END IF;
    IF f ? 'max' AND jsonb_typeof(val) = 'number' AND (val #>> '{}')::numeric > (f ->> 'max')::numeric THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'too_big', 'message', 'Above the maximum.');
    END IF;
    IF f ? 'min_length' AND jsonb_typeof(val) = 'string' AND char_length(val #>> '{}') < (f ->> 'min_length')::int THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'too_small', 'message', 'Too short.');
    END IF;
    IF f ? 'max_length' AND jsonb_typeof(val) = 'string' AND char_length(val #>> '{}') > (f ->> 'max_length')::int THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'too_big', 'message', 'Too long.');
    END IF;
    IF f ? 'pattern' AND jsonb_typeof(val) = 'string' AND (val #>> '{}') !~ (f ->> 'pattern') THEN
      errors := errors || jsonb_build_object('path', '/' || (f ->> 'name'), 'code', 'invalid_string', 'message', 'Does not match the required pattern.');
    END IF;
  END LOOP;
  IF (cfg ->> 'strict_unknown_fields')::boolean THEN
    SELECT errors || coalesce(jsonb_agg(jsonb_build_object('path', '/' || k, 'code', 'unknown_field', 'message', 'Unknown field.')), '[]'::jsonb)
      INTO errors FROM jsonb_object_keys(p_payload) k WHERE NOT (k = ANY (known));
  END IF;
  RETURN jsonb_build_object('valid', jsonb_array_length(errors) = 0, 'errors', errors, 'schema_key', s.key, 'version', s.version);
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "contract_engine.enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "contract_engine", "key": "contract_engine.enabled", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "contract_engine.strict_unknown_fields"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "contract_engine", "key": "contract_engine.strict_unknown_fields", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.contract_schemas TO pmis_definer;
GRANT SELECT, UPDATE ON public.contract_schemas TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.contract_schema_versions TO pmis_definer;
GRANT SELECT, UPDATE ON public.contract_schema_versions TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['contract_engine_cfg()', 'contract_schema_save(text,text,jsonb,text)', 'contract_schemas_json()', 'contract_validate(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.contract_engine_cfg(), public.contract_schema_save(text,text,jsonb,text), public.contract_schemas_json(), public.contract_validate(text,jsonb) TO pmis_app;
    GRANT SELECT ON public.contract_schemas TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.contract_schemas FROM pmis_app;
    GRANT SELECT ON public.contract_schema_versions TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.contract_schema_versions FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''contract_schemas''' IN def) = 0 AND position('''contract_schema_versions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' ''contract_schemas'', ''contract_schema_versions'',');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO public.contract_schemas (key, title, definition, openapi_fragment, db_check_sql)
SELECT 'engine.reason_input', 'Reason input',
  '{"fields":[{"name":"reason","type":"string","required":true,"min_length":3,"max_length":1000}]}'::jsonb,
  a ->> 'openapi_fragment', a ->> 'db_check_sql'
  FROM public.contract_artifacts('engine.reason_input', 'Reason input',
    '{"fields":[{"name":"reason","type":"string","required":true,"min_length":3,"max_length":1000}]}'::jsonb) a
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.contract_schemas (key, title, definition, openapi_fragment, db_check_sql)
SELECT 'engine.rag_band', 'RAG band',
  '{"fields":[{"name":"rag","type":"string","required":true,"enum":["green","amber","red","grey"]}]}'::jsonb,
  a ->> 'openapi_fragment', a ->> 'db_check_sql'
  FROM public.contract_artifacts('engine.rag_band', 'RAG band',
    '{"fields":[{"name":"rag","type":"string","required":true,"enum":["green","amber","red","grey"]}]}'::jsonb) a
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.contract_schemas (key, title, definition, openapi_fragment, db_check_sql)
SELECT 'engine.attachment_status', 'Attachment status',
  '{"fields":[{"name":"status","type":"string","required":true,"enum":["quarantined","ready","rejected","expired","legal_hold"]}]}'::jsonb,
  a ->> 'openapi_fragment', a ->> 'db_check_sql'
  FROM public.contract_artifacts('engine.attachment_status', 'Attachment status',
    '{"fields":[{"name":"status","type":"string","required":true,"enum":["quarantined","ready","rejected","expired","legal_hold"]}]}'::jsonb) a
ON CONFLICT (key) DO NOTHING;
