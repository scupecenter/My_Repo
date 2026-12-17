-- 10563_paste_templates (C5-16): save pasted name lists as templates, per person.
-- A template is a parsed name list stored under a name for one paste kind (site, contractor, user,
-- stakeholder, risk). The store is INDEPENDENT of the record templates (#3201/M5-3): a paste list is
-- names, not field values. Limits, declared: at most 20 templates per person, at most 500 names per
-- template (the same cap as a paste). Team sharing is a later named item, not built here.
--   * paste_templates (one row per template): user_id, kind, name (unique per person + kind + name),
--     names (jsonb array), version, timestamps.
--   * paste_templates_list(): the caller's templates, newest first.
--   * paste_template_save(kind, name, names): insert or replace by (person, kind, name); the 20-template
--     cap applies only when a new template is added. Names are validated element by element.
--   * paste_template_delete(id): delete one of the caller's templates; returns 1 when deleted, 0 when
--     it was not theirs (the API answers 404).
-- Mirror: db/sql/10563_paste_templates.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS paste_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('site', 'contractor', 'user', 'stakeholder', 'risk')),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  names jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(names) = 'array' AND jsonb_array_length(names) BETWEEN 1 AND 500),
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, name)
);

CREATE INDEX IF NOT EXISTS paste_templates_user_idx ON paste_templates (user_id, updated_at DESC);

ALTER TABLE paste_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE paste_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON paste_templates FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON paste_templates FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The caller's templates, newest first.
CREATE OR REPLACE FUNCTION paste_templates_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name, 'names', names,
    'version', version, 'updated_at', updated_at) ORDER BY updated_at DESC), '[]'::jsonb)
  FROM public.paste_templates WHERE user_id = public.app_actor();
$$;

-- Save a template (insert, or replace the names of the same person + kind + name). At most 20 per person.
CREATE OR REPLACE FUNCTION paste_template_save(p_kind text, p_name text, p_names jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); nm text := btrim(coalesce(p_name, '')); el text; row_id uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user', 'stakeholder', 'risk') THEN
    RAISE EXCEPTION 'paste_template_save: unknown kind %', p_kind USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(nm) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'paste_template_save: name must be 1 to 100 characters' USING ERRCODE = 'check_violation';
  END IF;
  IF p_names IS NULL OR jsonb_typeof(p_names) <> 'array' OR jsonb_array_length(p_names) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'paste_template_save: names must be 1 to 500 names' USING ERRCODE = 'check_violation';
  END IF;
  FOR el IN SELECT jsonb_array_elements_text(p_names) LOOP
    IF char_length(btrim(el)) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'paste_template_save: every name must be 1 to 200 characters' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  SELECT id INTO row_id FROM public.paste_templates WHERE user_id = a AND kind = p_kind AND name = nm;
  IF row_id IS NULL AND (SELECT count(*) FROM public.paste_templates WHERE user_id = a) >= 20 THEN
    RAISE EXCEPTION 'paste_template_limit' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.paste_templates (user_id, kind, name, names) VALUES (a, p_kind, nm, p_names)
    ON CONFLICT (user_id, kind, name) DO UPDATE SET names = EXCLUDED.names, version = paste_templates.version + 1, updated_at = now()
    RETURNING id INTO row_id;
  RETURN (SELECT jsonb_build_object('id', id, 'kind', kind, 'name', name, 'names', names, 'version', version, 'updated_at', updated_at)
    FROM public.paste_templates WHERE id = row_id);
END $$;

-- Delete one of the caller's templates; 1 when deleted, 0 when it was not theirs.
CREATE OR REPLACE FUNCTION paste_template_delete(p_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.paste_templates WHERE id = p_id AND user_id = public.app_actor();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text; app_roles text;
BEGIN
  FOREACH f IN ARRAY ARRAY['paste_templates_list()', 'paste_template_save(text,text,jsonb)', 'paste_template_delete(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE paste_templates OWNER TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON paste_templates TO pmis_definer;
  GRANT EXECUTE ON FUNCTION paste_templates_list(), paste_template_save(text, text, jsonb), paste_template_delete(uuid) TO pmis_app;
  GRANT SELECT ON paste_templates TO pmis_app;
  -- Dual revoke: app_grants.sql grants sham_app directly, so revoke from both app roles that exist.
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO app_roles FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON paste_templates FROM %s', app_roles);
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.paste_templates TO pmis_reset_owner;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('paste_templates_applied', 'workflow', NULL,
        jsonb_build_object('paste_templates', 'per-person paste-list templates added (max 20 per person, 500 names each)'),
        'Save pasted name lists as templates (migration 10563, C5-16, contract 0.15.10563).');
