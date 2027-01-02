-- Field defaults per record type, clear-the-fill support, alternative suggestion on
-- archive, and portfolio-level defaults inherited by projects (C5-3, contract 0.15.10501).
--
-- Depends on migration 10031 (M5-3: user_record_templates.is_default,
-- project_record_defaults, record_tpl_set_default/clear_default, the archive revocation).
-- Migration numbers apply in order, so 10031 lands first on any database that takes both.
-- Mirror: pmis/db/sql/202701021205_field_defaults_per_type_portfolio.sql (byte-identical).
--
-- Inheritance order (most specific wins), documented in pmis/docs/spec/field-defaults.md:
--   explicit template
--   > the caller's default for this record type      (user_type)
--   > the caller's register-wide default             (user_register)
--   > the project default of the register            (project, migration 10031)
--   > the portfolio default for this record type     (portfolio, scope record_type)
--   > the portfolio register-wide default            (portfolio, scope register)
--   > empty.
-- There is still no project or portfolio entity table (see 10031): the project level is
-- the program-level default per register and the portfolio level is the level above it,
-- keyed by (register_key, record_type). When the PMO projects/portfolios tables land,
-- both tables gain their entity key and the chain above does not change.
--
-- Who may set what: a person sets only their own defaults (another person's template
-- answers 404, never 403); the project and portfolio defaults are set by a System Admin
-- or an all-regions delegate of settings edit, with a reason. Every switch, every
-- portfolio/project change and every reported application is audited.

-- 1. A default has a scope: one record type, or the whole register (NULL). The single
--    default of 10031 becomes the register-wide default (its scope stays NULL).
ALTER TABLE public.user_record_templates
  ADD COLUMN default_record_type text
    CHECK (default_record_type IS NULL OR default_record_type ~ '^[a-z][a-z0-9_-]{0,80}$'),
  ADD COLUMN use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  ADD COLUMN last_used_at timestamptz;
DROP INDEX IF EXISTS public.user_record_templates_default_uq;
CREATE UNIQUE INDEX user_record_templates_default_scope_uq
  ON public.user_record_templates (user_id, register_key, coalesce(default_record_type, ''))
  WHERE is_active AND is_default;

-- 2. Portfolio-level defaults: one payload snapshot per register and record type
--    (NULL type = register-wide), inherited by every project that sets no default
--    of its own. A snapshot, not a reference, so hiding a template never breaks it.
CREATE TABLE public.portfolio_record_defaults (
  register_key text NOT NULL CHECK (register_key ~ '^[a-z][a-z0-9_-]{0,80}$'),
  record_type  text CHECK (record_type IS NULL OR record_type ~ '^[a-z][a-z0-9_-]{0,80}$'),
  payload      jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 20480),
  set_by       uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  reason       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX portfolio_record_defaults_scope_uq
  ON public.portfolio_record_defaults (register_key, coalesce(record_type, ''));
ALTER TABLE public.portfolio_record_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_record_defaults FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.portfolio_record_defaults FOR ALL TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- 3. record_tpl_json gains the default scope and the use count. Patched in place
--    (anchor: the is_default pair added by 10031).
DO $$
DECLARE def text;
  anchor text := $a$'is_default', t.is_default)$a$;
  replacement text := $a$'is_default', t.is_default, 'default_record_type', t.default_record_type, 'use_count', t.use_count)$a$;
  hits int;
BEGIN
  def := public.pg_get_functiondef('public.record_tpl_json(public.user_record_templates)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'record_tpl_json not found'; END IF;
  IF position('default_record_type' IN def) > 0 THEN RETURN; END IF;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'record_tpl_json: expected one is_default pair to patch, found % (migration 10031 must apply first)', hits; END IF;
  EXECUTE replace(def, anchor, replacement);
END $$;

-- 4. Set one of the caller's own active templates as the default for a scope.
--    p_has_scope false: the scope is the template's own record type (NULL = register-wide).
--    p_has_scope true: the scope is p_record_type (NULL = register-wide, chosen explicitly).
--    The previous default of the same scope is cleared in the same write; a template that
--    was the default of another scope moves. Every switch is audited with the scope and
--    the previous default named. Another person's template answers not_found: 404.
CREATE OR REPLACE FUNCTION public.record_tpl_set_default(p_id uuid, p_record_type text, p_has_scope boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
  scope text; old_id uuid; old_name text; was_scope text;
BEGIN
  SELECT * INTO t FROM public.user_record_templates WHERE id = p_id AND user_id = a AND is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  scope := CASE WHEN p_has_scope THEN p_record_type ELSE t.record_type END;
  IF scope IS NOT NULL AND scope !~ '^[a-z][a-z0-9_-]{0,80}$' THEN
    PERFORM public.sv_fail('validation_failed', 'Give the record type.');
  END IF;
  was_scope := CASE WHEN t.is_default THEN t.default_record_type ELSE NULL END;
  SELECT id, name INTO old_id, old_name FROM public.user_record_templates
    WHERE user_id = a AND register_key = t.register_key AND is_active AND is_default
      AND coalesce(default_record_type, '') = coalesce(scope, '') AND id <> t.id;
  UPDATE public.user_record_templates SET is_default = false, default_record_type = NULL
    WHERE user_id = a AND register_key = t.register_key AND is_active AND is_default
      AND coalesce(default_record_type, '') = coalesce(scope, '') AND id <> t.id;
  IF NOT t.is_default OR coalesce(t.default_record_type, '') <> coalesce(scope, '') THEN
    UPDATE public.user_record_templates SET is_default = true, default_record_type = scope WHERE id = t.id;
    PERFORM public.log_audit_write('field_default_set', 'user_record_template', p_id::text,
      jsonb_build_object('is_default', t.is_default, 'register_key', t.register_key, 'name', t.name,
        'record_type', was_scope,
        'previous_default', CASE WHEN old_id IS NULL THEN NULL ELSE jsonb_build_object('id', old_id, 'name', old_name) END),
      jsonb_build_object('is_default', true, 'register_key', t.register_key, 'name', t.name, 'record_type', scope),
      CASE WHEN scope IS NULL THEN 'Set as the default template for this register.'
           ELSE 'Set as the default template for this record type.' END);
  END IF;
  SELECT * INTO t FROM public.user_record_templates WHERE id = p_id;
  RETURN public.record_tpl_json(t);
END $$;

-- The 10031 one-argument door keeps working: the scope is the template's own type.
CREATE OR REPLACE FUNCTION public.record_tpl_set_default(p_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.record_tpl_set_default(p_id, NULL, false);
$$;

-- 5. Clear the caller's default of one scope. p_has_scope false clears the register-wide
--    default (the 10031 behaviour); true clears the scope named by p_record_type.
--    A no-op when none is set (still 200); audited only when one was actually cleared.
CREATE OR REPLACE FUNCTION public.record_tpl_clear_default(p_register text, p_record_type text, p_has_scope boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE; scope text;
BEGIN
  scope := CASE WHEN p_has_scope THEN p_record_type ELSE NULL END;
  IF scope IS NOT NULL AND scope !~ '^[a-z][a-z0-9_-]{0,80}$' THEN
    PERFORM public.sv_fail('validation_failed', 'Give the record type.');
  END IF;
  SELECT * INTO t FROM public.user_record_templates
    WHERE user_id = a AND register_key = p_register AND is_active AND is_default
      AND coalesce(default_record_type, '') = coalesce(scope, '');
  IF t.id IS NOT NULL THEN
    UPDATE public.user_record_templates SET is_default = false, default_record_type = NULL WHERE id = t.id;
    PERFORM public.log_audit_write('field_default_cleared', 'user_record_template', t.id::text,
      jsonb_build_object('is_default', true, 'register_key', t.register_key, 'name', t.name, 'record_type', scope),
      jsonb_build_object('is_default', false, 'register_key', t.register_key, 'name', t.name, 'record_type', scope),
      'Cleared the default template for this scope.');
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'record_type', scope, 'is_default', false, 'template_id', t.id);
END $$;

CREATE OR REPLACE FUNCTION public.record_tpl_clear_default(p_register text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.record_tpl_clear_default(p_register, NULL, false);
$$;

-- 6. The alternative suggested when a default is archived. Documented ranking:
--    same record type first (the archived default's scope, then the template's type),
--    then the most used, then the newest. Archived templates are never suggested.
CREATE OR REPLACE FUNCTION public.record_tpl_alternative(p_register text, p_scope text, p_exclude uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.user_record_templates x
    WHERE x.user_id = a AND x.is_active AND x.register_key = p_register AND x.id <> p_exclude
    ORDER BY (p_scope IS NOT NULL AND coalesce(x.record_type, '') = p_scope) DESC,
             x.use_count DESC, x.created_at DESC, lower(x.name)
    LIMIT 1;
  IF t.id IS NULL THEN RETURN NULL; END IF;
  RETURN public.record_tpl_json(t);
END $$;

-- 7. Hiding a template revokes its default (10031) and, when it was a default, the
--    answer carries a suggested alternative for the same scope (or an explicit
--    no_alternative), instead of silent emptiness. Accepting the suggestion is the
--    normal set-default door, audited like every switch.
CREATE OR REPLACE FUNCTION public.record_tpl_archive(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
  was_default boolean := false; scope text; suggestion jsonb;
BEGIN
  SELECT is_default, default_record_type INTO was_default, scope
    FROM public.user_record_templates WHERE id = p_id AND user_id = a AND is_active;
  UPDATE public.user_record_templates x
    SET is_active = false, is_default = false, default_record_type = NULL
    WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF coalesce(was_default, false) THEN
    PERFORM public.log_audit_write('field_default_cleared', 'user_record_template', p_id::text,
      jsonb_build_object('is_default', true, 'register_key', t.register_key, 'name', t.name, 'record_type', scope),
      jsonb_build_object('is_default', false, 'register_key', t.register_key, 'name', t.name, 'record_type', scope),
      'Hiding the template revokes its default.');
    suggestion := public.record_tpl_alternative(t.register_key, coalesce(scope, t.record_type), p_id);
  END IF;
  RETURN public.record_tpl_json(t) || jsonb_build_object(
    'was_default', coalesce(was_default, false),
    'default_record_type', scope,
    'suggested_alternative', suggestion,
    'no_alternative', coalesce(was_default, false) AND suggestion IS NULL);
END $$;

-- 8. A reported application of a default (or an explicit template): the use count that
--    ranks suggestions, and an audit row naming the source level. The web reports it
--    only while the field_defaults.audit_applied setting is on.
CREATE OR REPLACE FUNCTION public.record_tpl_mark_applied(p_register text, p_record_type text, p_source text, p_template_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
BEGIN
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN
    PERFORM public.sv_fail('validation_failed', 'Give the register.');
  END IF;
  IF p_source NOT IN ('explicit_template', 'user_type', 'user_register', 'project', 'portfolio') THEN
    PERFORM public.sv_fail('validation_failed', 'Give the source of the fill.');
  END IF;
  IF p_template_id IS NOT NULL THEN
    UPDATE public.user_record_templates
      SET use_count = use_count + 1, last_used_at = clock_timestamp()
      WHERE id = p_template_id AND user_id = a AND is_active AND register_key = p_register
      RETURNING * INTO t;
    IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  END IF;
  PERFORM public.log_audit_write('field_default_applied',
    CASE WHEN p_template_id IS NULL THEN 'register' ELSE 'user_record_template' END,
    coalesce(p_template_id::text, p_register),
    NULL,
    jsonb_build_object('register_key', p_register, 'record_type', p_record_type, 'source', p_source,
      'template_id', p_template_id, 'use_count', t.use_count),
    'A default template filled a new form.');
  RETURN jsonb_build_object('register_key', p_register, 'record_type', p_record_type,
    'source', p_source, 'template_id', p_template_id, 'use_count', t.use_count);
END $$;

-- 9. The portfolio default that applies to a register and type: the type scope first,
--    then the register-wide scope. Null when neither is set.
CREATE OR REPLACE FUNCTION public.portfolio_record_default_json(p_register text, p_type text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('register_key', d.register_key, 'record_type', d.record_type, 'data', d.payload,
      'set_by', d.set_by, 'updated_at', to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'scope', CASE WHEN d.record_type IS NULL THEN 'register' ELSE 'record_type' END, 'inherited', true)
  FROM public.portfolio_record_defaults d
  WHERE d.register_key = p_register AND (d.record_type IS NULL OR d.record_type = p_type)
  ORDER BY (d.record_type IS NOT NULL) DESC
  LIMIT 1;
$$;

-- Every portfolio default of a register (both scopes), for the settings screens.
CREATE OR REPLACE FUNCTION public.portfolio_record_defaults_json(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'record_type', d.record_type,
      'data', d.payload, 'set_by', d.set_by,
      'updated_at', to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'scope', CASE WHEN d.record_type IS NULL THEN 'register' ELSE 'record_type' END, 'inherited', true)
      ORDER BY d.record_type NULLS FIRST), '[]'::jsonb)
  FROM public.portfolio_record_defaults d WHERE d.register_key = p_register;
$$;

-- Set (or replace) a portfolio default. System Admin, or an all-regions delegate of
-- settings edit (the portfolio-manager right until a portfolio entity exists), with a
-- reason; audited with the previous value.
CREATE OR REPLACE FUNCTION public.admin_set_portfolio_record_default(p_register text, p_type text, p_data jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before_ jsonb; a uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF p_type IS NOT NULL AND p_type !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the record type.'); END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR pg_column_size(p_data) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object of at most 20 KB.'); END IF;
  a := public.app_actor();
  SELECT jsonb_build_object('register_key', d.register_key, 'record_type', d.record_type, 'data', d.payload)
    INTO before_ FROM public.portfolio_record_defaults d
    WHERE d.register_key = p_register AND coalesce(d.record_type, '') = coalesce(p_type, '');
  DELETE FROM public.portfolio_record_defaults
    WHERE register_key = p_register AND coalesce(record_type, '') = coalesce(p_type, '');
  INSERT INTO public.portfolio_record_defaults (register_key, record_type, payload, set_by, reason)
    VALUES (p_register, p_type, p_data, a, btrim(p_reason));
  PERFORM public.log_audit_write('portfolio_record_default_set', 'portfolio_record_default',
    p_register || coalesce(':' || p_type, ''), before_,
    public.portfolio_record_default_json(p_register, p_type), btrim(p_reason));
  RETURN public.portfolio_record_default_json(p_register, p_type);
END $$;

-- Clear a portfolio default of one scope; projects fall back to empty (or their own
-- default). A no-op when none is set; audited only when one was actually cleared.
CREATE OR REPLACE FUNCTION public.admin_clear_portfolio_record_default(p_register text, p_type text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT jsonb_build_object('register_key', d.register_key, 'record_type', d.record_type, 'data', d.payload)
    INTO before_ FROM public.portfolio_record_defaults d
    WHERE d.register_key = p_register AND coalesce(d.record_type, '') = coalesce(p_type, '');
  IF before_ IS NOT NULL THEN
    DELETE FROM public.portfolio_record_defaults
      WHERE register_key = p_register AND coalesce(record_type, '') = coalesce(p_type, '');
    PERFORM public.log_audit_write('portfolio_record_default_cleared', 'portfolio_record_default',
      p_register || coalesce(':' || p_type, ''), before_, NULL, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'record_type', p_type, 'data', NULL);
END $$;

-- 10. The resolved default and the whole chain, most specific first, so the form can
--     apply the first level its settings allow and can name the level it used
--     (including the "inherited from portfolio" and override badges).
CREATE OR REPLACE FUNCTION public.record_tpl_resolved_default(p_register text, p_type text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); chain jsonb := '[]'::jsonb; e jsonb;
BEGIN
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN
    PERFORM public.sv_fail('validation_failed', 'Give the register.');
  END IF;
  IF p_type IS NOT NULL THEN
    SELECT jsonb_build_object('source', 'user_type', 'template_id', t.id, 'name', t.name,
             'record_type', t.default_record_type, 'data', t.payload)
      INTO e FROM public.user_record_templates t
      WHERE t.user_id = a AND t.is_active AND t.is_default AND t.register_key = p_register
        AND t.default_record_type = p_type;
    IF e IS NOT NULL THEN chain := chain || e; END IF;
  END IF;
  e := NULL;
  SELECT jsonb_build_object('source', 'user_register', 'template_id', t.id, 'name', t.name,
           'record_type', t.record_type, 'data', t.payload)
    INTO e FROM public.user_record_templates t
    WHERE t.user_id = a AND t.is_active AND t.is_default AND t.register_key = p_register
      AND t.default_record_type IS NULL;
  IF e IS NOT NULL THEN chain := chain || e; END IF;
  e := NULL;
  SELECT jsonb_build_object('source', 'project', 'template_id', NULL, 'name', NULL,
           'record_type', d.record_type, 'data', d.payload)
    INTO e FROM public.project_record_defaults d
    WHERE d.register_key = p_register AND (d.record_type IS NULL OR p_type IS NULL OR d.record_type = p_type);
  IF e IS NOT NULL THEN chain := chain || e; END IF;
  e := public.portfolio_record_default_json(p_register, p_type);
  IF e IS NOT NULL THEN
    chain := chain || jsonb_build_object('source', 'portfolio', 'template_id', NULL, 'name', NULL,
      'record_type', e -> 'record_type', 'data', e -> 'data', 'scope', e -> 'scope', 'inherited', true);
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'record_type', p_type,
    'precedence', jsonb_build_array('explicit_template', 'user_type', 'user_register', 'project', 'portfolio'),
    'chain', chain, 'resolved', chain -> 0);
END $$;

-- 11. Settings: the ui.features section field_defaults, complete. enabled (10031, on by
--     default) plus the C5-3 toggles, each present even while inactive and off by
--     default: per_record_type, clear_fill_button, suggest_alternative,
--     portfolio_inheritance, audit_applied. Seed and validation patched in place and
--     idempotently (the 8905 pattern); a section that is already known is left alone.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"field_defaults": {"enabled": true, "per_record_type": false, "clear_fill_button": false, "suggest_alternative": false, "portfolio_inheritance": false, "audit_applied": false}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  list_add text := ''', ''field_defaults'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'field_defaults';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_defaults', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'per_record_type', 'clear_fill_button', 'suggest_alternative', 'portfolio_inheritance', 'audit_applied') THEN errs := errs || public.reg_err_item('/sections/field_defaults/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'per_record_type', 'clear_fill_button', 'suggest_alternative', 'portfolio_inheritance', 'audit_applied'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/field_defaults/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_defaults"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/field_defaults' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Ownership and grants (0166 pattern, as in 0741 and 10031)
DO $$
BEGIN
  ALTER TABLE public.portfolio_record_defaults OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_set_default(uuid, text, boolean) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_set_default(uuid) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_clear_default(text, text, boolean) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_clear_default(text) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_alternative(text, text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_archive(uuid) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_mark_applied(text, text, text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION public.portfolio_record_default_json(text, text) OWNER TO sham_definer;
  ALTER FUNCTION public.portfolio_record_defaults_json(text) OWNER TO sham_definer;
  ALTER FUNCTION public.admin_set_portfolio_record_default(text, text, jsonb, text) OWNER TO sham_definer;
  ALTER FUNCTION public.admin_clear_portfolio_record_default(text, text, text) OWNER TO sham_definer;
  ALTER FUNCTION public.record_tpl_resolved_default(text, text) OWNER TO sham_definer;
  ALTER FUNCTION public.ui_features_seed() OWNER TO sham_definer;
  ALTER FUNCTION public.ui_features_validate(jsonb) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.record_tpl_set_default(uuid, text, boolean), public.record_tpl_set_default(uuid),
    public.record_tpl_clear_default(text, text, boolean), public.record_tpl_clear_default(text),
    public.record_tpl_alternative(text, text, uuid), public.record_tpl_archive(uuid),
    public.record_tpl_mark_applied(text, text, text, uuid),
    public.portfolio_record_default_json(text, text), public.portfolio_record_defaults_json(text),
    public.admin_set_portfolio_record_default(text, text, jsonb, text),
    public.admin_clear_portfolio_record_default(text, text, text),
    public.record_tpl_resolved_default(text, text),
    public.ui_features_seed(), public.ui_features_validate(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.record_tpl_set_default(uuid, text, boolean), public.record_tpl_set_default(uuid),
    public.record_tpl_clear_default(text, text, boolean), public.record_tpl_clear_default(text),
    public.record_tpl_alternative(text, text, uuid), public.record_tpl_archive(uuid),
    public.record_tpl_mark_applied(text, text, text, uuid),
    public.portfolio_record_default_json(text, text), public.portfolio_record_defaults_json(text),
    public.admin_set_portfolio_record_default(text, text, jsonb, text),
    public.admin_clear_portfolio_record_default(text, text, text),
    public.record_tpl_resolved_default(text, text),
    public.ui_features_seed(), public.ui_features_validate(jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.portfolio_record_defaults TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_tpl_set_default(uuid, text, boolean), public.record_tpl_set_default(uuid),
      public.record_tpl_clear_default(text, text, boolean), public.record_tpl_clear_default(text),
      public.record_tpl_alternative(text, text, uuid), public.record_tpl_archive(uuid),
      public.record_tpl_mark_applied(text, text, text, uuid),
      public.portfolio_record_default_json(text, text), public.portfolio_record_defaults_json(text),
      public.admin_set_portfolio_record_default(text, text, jsonb, text),
      public.admin_clear_portfolio_record_default(text, text, text),
      public.record_tpl_resolved_default(text, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the portfolio defaults are configuration, KEPT with the
-- project defaults and the personal templates. Patch idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''portfolio_record_defaults''' IN def) = 0 THEN
    IF position('''project_record_defaults''' IN def) > 0 THEN
      def := replace(def, '''project_record_defaults''', '''project_record_defaults'', ''portfolio_record_defaults''');
    ELSIF position('''user_record_templates''' IN def) > 0 THEN
      def := replace(def, '''user_record_templates''', '''user_record_templates'', ''portfolio_record_defaults''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found';
    END IF;
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.portfolio_record_defaults TO sham_reset_owner;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_defaults_per_type_portfolio_applied', 'migration', '202701021205_field_defaults_per_type_portfolio',
        jsonb_build_object('migration', '202701021205_field_defaults_per_type_portfolio', 'depends_on', '10031_field_defaults',
          'adds', ARRAY['user_record_templates.default_record_type', 'user_record_templates.use_count', 'portfolio_record_defaults'],
          'functions', ARRAY['record_tpl_set_default(uuid,text,boolean)', 'record_tpl_clear_default(text,text,boolean)', 'record_tpl_alternative', 'record_tpl_mark_applied', 'portfolio_record_default_json', 'admin_set_portfolio_record_default', 'admin_clear_portfolio_record_default', 'record_tpl_resolved_default']),
        'Migration 10501: field defaults per record type, alternative suggestion on archive, and portfolio-level defaults (C5-3).');
