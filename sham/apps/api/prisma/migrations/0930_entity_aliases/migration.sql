-- 0930 (data intake DI-1, contract 0.15.930): one alias table and one normaliser for the names a file may use for a site, a contractor or a person.
-- The import aliases of 0060 (region, role) stay where they are. This adds the three kinds that had no table, in the same screen (Settings > Template mapping)
-- and on the same endpoint (`/import-aliases`), with the same right (templates edit for all regions), a reason and an audit row. An alias is never a grant:
-- it only says which existing record a written name means. Hide, never delete: an alias is switched off, not removed.
--
-- alias_norm(text): the one way a name is compared. search_norm (0099: Arabic letter forms, tashkeel, Arabic-Indic digits, accents, lower case), then every
-- run of punctuation or space becomes one space. Immutable, so later matching steps can index it.

CREATE OR REPLACE FUNCTION alias_norm(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT btrim(regexp_replace(public.search_norm(t), '[^[:alnum:]\u0621-\u064A]+', ' ', 'g'))
$$;

CREATE TABLE entity_aliases (
  kind       TEXT NOT NULL CHECK (kind IN ('site', 'contractor', 'user')),
  alias      TEXT NOT NULL CHECK (alias = public.alias_norm(alias) AND char_length(alias) BETWEEN 1 AND 120),
  label      TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  target_id  UUID NOT NULL,
  source     TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'learned')),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  note       TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, alias)
);
CREATE INDEX entity_aliases_target_idx ON entity_aliases (kind, target_id);
COMMENT ON TABLE entity_aliases IS 'DI-1: a written name (alias, normalised by alias_norm) and the site, contractor or user it means. Written only by imp_entity_alias_save. Never a grant; switched off, never deleted.';

-- The record a typed target names: site (Site ID or Site Owner ID), contractor (name or id), user (email or employee id). One match or an error.
CREATE OR REPLACE FUNCTION entity_alias_target(p_kind text, p_target text) RETURNS TABLE (id uuid, code text, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text := btrim(coalesce(p_target, ''));
BEGIN
  IF p_kind = 'site' THEN
    RETURN QUERY SELECT s.id, s.site_code::text, s.name::text FROM public.sites s WHERE upper(s.site_code) = upper(t) OR upper(s.owner_site_id) = upper(t);
  ELSIF p_kind = 'contractor' THEN
    RETURN QUERY SELECT e.id, e.name::text, e.name::text FROM public.external_parties e WHERE e.id::text = t OR lower(e.name) = lower(t);
  ELSIF p_kind = 'user' THEN
    RETURN QUERY SELECT u.id, u.email::text, u.display_name::text FROM public.users u WHERE lower(u.email) = lower(t) OR u.employee_id::text = t;
  END IF;
END $$;

-- What a written name means: {status: mapped, target_id, label} or {status: unknown}. Used by the matching steps of the data intake.
CREATE OR REPLACE FUNCTION entity_alias_resolve(p_kind text, p_value text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT jsonb_build_object('status', 'mapped', 'target_id', a.target_id, 'label', a.label)
                   FROM public.entity_aliases a WHERE a.kind = p_kind AND a.alias = public.alias_norm(p_value) AND a.is_active),
                  jsonb_build_object('status', 'unknown'))
$$;

-- Saves one alias (create or change). Same right as imp_alias_save (0060): templates edit for all regions, a reason, audited.
CREATE OR REPLACE FUNCTION imp_entity_alias_save(p_kind text, p_alias text, p_label text, p_target text, p_active boolean, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); al text := public.alias_norm(p_alias); lbl text := btrim(coalesce(p_label, p_alias, '')); before jsonb; after jsonb; n int; tid uuid;
  errs jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The import aliases need templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'); END IF;
  IF char_length(al) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/alias', 'required', 'The name is 1 to 120 characters with at least one letter or digit.'); END IF;
  IF char_length(lbl) NOT BETWEEN 1 AND 120 THEN lbl := left(coalesce(nullif(lbl, ''), p_alias, ''), 120); END IF;
  IF coalesce(char_length(btrim(p_reason)), 0) < 3 THEN errs := errs || public.reg_err_item('/reason', 'required', 'A reason is required.'); END IF;
  IF p_kind IN ('site', 'contractor', 'user') THEN
    SELECT count(*), min(t.id::text)::uuid INTO n, tid FROM public.entity_alias_target(p_kind, p_target) t;
    IF n = 0 THEN errs := errs || public.reg_err_item('/target', 'invalid', 'No record has this ' || CASE p_kind WHEN 'site' THEN 'Site ID' WHEN 'contractor' THEN 'name' ELSE 'email or employee id' END || '.');
    ELSIF n > 1 THEN errs := errs || public.reg_err_item('/target', 'ambiguous', 'More than one record has this value.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT to_jsonb(a) INTO before FROM public.entity_aliases a WHERE a.kind = p_kind AND a.alias = al;
  INSERT INTO public.entity_aliases (kind, alias, label, target_id, is_active, note, updated_by, updated_at)
  VALUES (p_kind, al, left(lbl, 120), tid, coalesce(p_active, true), left(p_note, 500), actor, now())
  ON CONFLICT (kind, alias) DO UPDATE SET label = EXCLUDED.label, target_id = EXCLUDED.target_id, is_active = EXCLUDED.is_active, note = EXCLUDED.note,
    source = 'manual', updated_by = actor, updated_at = now();
  SELECT to_jsonb(a) INTO after FROM public.entity_aliases a WHERE a.kind = p_kind AND a.alias = al;
  PERFORM public.log_audit_write('import_alias.save', p_kind || '_alias', al, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- Row security and rights, as region_aliases (0060): everyone reads, only the definer functions write.
ALTER TABLE entity_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON entity_aliases FOR SELECT USING (true);
CREATE POLICY rls_definer ON entity_aliases FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON entity_aliases TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['alias_norm(text)', 'entity_alias_target(text,text)', 'entity_alias_resolve(text,text)',
    'imp_entity_alias_save(text,text,text,text,boolean,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON entity_aliases FROM pmis_app;
    GRANT SELECT ON entity_aliases TO pmis_app;
    GRANT EXECUTE ON FUNCTION alias_norm(text), entity_alias_resolve(text,text), imp_entity_alias_save(text,text,text,text,boolean,text,text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the aliases are configuration (KEEP). data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_aliases''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''entity_aliases''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.entity_aliases TO pmis_reset_owner;
