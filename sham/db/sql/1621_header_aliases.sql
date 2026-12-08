-- 1621 (DI-15): written column names a register import also accepts. Additive. One table, one definer function, same right as the other import aliases.
CREATE TABLE register_header_aliases (
  register        TEXT NOT NULL CHECK (char_length(register) BETWEEN 1 AND 60),
  template_header TEXT NOT NULL CHECK (char_length(btrim(template_header)) BETWEEN 1 AND 200),
  alias           TEXT NOT NULL CHECK (alias = public.alias_norm(alias) AND char_length(alias) BETWEEN 1 AND 120),
  label           TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  updated_by      UUID,
  updated_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (register, alias)
);
COMMENT ON TABLE register_header_aliases IS 'DI-15: a column name written in a file and the register template column it means. Written only by imp_header_alias_save. Never a grant; switched off, never deleted.';

CREATE OR REPLACE FUNCTION imp_header_alias_save(p_register text, p_template_header text, p_alias text, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); al text := public.alias_norm(p_alias); before jsonb; after jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The import aliases need templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF coalesce(char_length(btrim(p_register)), 0) = 0 THEN errs := errs || public.reg_err_item('/register', 'required', 'The register is required.'); END IF;
  IF coalesce(char_length(btrim(p_template_header)), 0) = 0 THEN errs := errs || public.reg_err_item('/template_header', 'required', 'The register column is required.'); END IF;
  IF char_length(al) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/alias', 'required', 'The name is 1 to 120 characters with at least one letter or digit.'); END IF;
  IF coalesce(char_length(btrim(p_reason)), 0) < 3 THEN errs := errs || public.reg_err_item('/reason', 'required', 'A reason is required.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT to_jsonb(a) INTO before FROM public.register_header_aliases a WHERE a.register = p_register AND a.alias = al;
  INSERT INTO public.register_header_aliases (register, template_header, alias, label, is_active, updated_by, updated_at)
  VALUES (btrim(p_register), btrim(p_template_header), al, left(btrim(p_alias), 120), coalesce(p_active, true), actor, now())
  ON CONFLICT (register, alias) DO UPDATE SET template_header = EXCLUDED.template_header, label = EXCLUDED.label, is_active = EXCLUDED.is_active,
    updated_by = actor, updated_at = now();
  SELECT to_jsonb(a) INTO after FROM public.register_header_aliases a WHERE a.register = p_register AND a.alias = al;
  PERFORM public.log_audit_write('import_alias.save', 'header_alias', p_register || ':' || al, before, after, btrim(p_reason));
  RETURN after;
END $$;

ALTER TABLE register_header_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON register_header_aliases FOR SELECT USING (true);
CREATE POLICY rls_definer ON register_header_aliases FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON register_header_aliases TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION imp_header_alias_save(text,text,text,boolean,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION imp_header_alias_save(text,text,text,boolean,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION imp_header_alias_save(text,text,text,boolean,text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_header_aliases FROM pmis_app;
    GRANT SELECT ON register_header_aliases TO pmis_app;
    GRANT EXECUTE ON FUNCTION imp_header_alias_save(text,text,text,boolean,text) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_header_aliases''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''register_header_aliases''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.register_header_aliases TO pmis_reset_owner;
