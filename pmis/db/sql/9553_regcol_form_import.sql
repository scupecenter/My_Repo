-- 9553 (P3, columns-and-direct-edit plan 2026-11-25): the tick matrix per column gains Form and Import, and the reason rules follow the plan.
--   in_form: the column shows in the record form of the register. in_import: the import of the register file reads the column; a column with
--   in_import = false stays in the template as a grey locked column and is never read (like a computed column or the record ID).
--   Reason rules: a reason is optional for an add and for a pure rename (labels only). A delete, a type change, hiding in the template and
--   every other change keep the reason.
ALTER TABLE public.register_fields ADD COLUMN in_form boolean NOT NULL DEFAULT true;
ALTER TABLE public.register_fields ADD COLUMN in_import boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.register_fields.in_form IS '9553: the column shows in the record form.';
COMMENT ON COLUMN public.register_fields.in_import IS '9553: the import of the register file reads the column (false: a grey locked column in the template, never read).';

-- The column door: admin_reg_field_save on main is a wrapper chain (956 scan -> 955 currency -> 954 auto_number -> the 0094 body, renamed
-- admin_reg_field_save_core). The wrappers delegate the reason and the patch untouched, so the two changes of this migration land only in the
-- core, patched in place (0640 pattern): every (old, new) pair is found exactly once, or its new text is there already.
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(sig regprocedure, pairs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text := pg_get_functiondef(sig); i int; o text; n text;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) / 2 LOOP
    o := pairs[2 * i - 1]; n := pairs[2 * i];
    IF position(n IN d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '9553: % not found exactly once in %', left(o, 60), sig; END IF;
    d := replace(d, o, n);
  END LOOP;
  EXECUTE d;
END $f$;

SELECT pg_temp.patch_fn('admin_reg_field_save_core(text,text,boolean,jsonb,text,integer,boolean)'::regprocedure, ARRAY[
  $a$ARRAY['label_en', 'label_ar', 'import_aliases', 'section', 'sort_order', 'in_list', 'in_filter', 'in_template', 'in_export'];$a$,
  $b$ARRAY['label_en', 'label_ar', 'import_aliases', 'section', 'sort_order', 'in_list', 'in_filter', 'in_template', 'in_export', 'in_form', 'in_import'];$b$,
  $a$  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);$a$,
  $b$  -- 9553: a reason is optional for an add and for a pure rename (labels only); a delete, a type change, hiding in the template and every other change keep it.
  IF NOT p_create AND EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('label_en', 'label_ar')) THEN
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  PERFORM public.rcol_need_register(p_register);$b$,
  $a$'in_template', 'in_export', 'is_active', 'columns', 'formula', 'import_aliases') THEN$a$,
  $b$'in_template', 'in_export', 'in_form', 'in_import', 'is_active', 'columns', 'formula', 'import_aliases') THEN$b$,
  $a$FOREACH k IN ARRAY ARRAY['required', 'in_list', 'in_filter', 'in_template', 'in_export', 'is_active'] LOOP$a$,
  $b$FOREACH k IN ARRAY ARRAY['required', 'in_list', 'in_filter', 'in_template', 'in_export', 'in_form', 'in_import', 'is_active'] LOOP$b$,
  $a$in_filter, in_template, in_export, import_aliases)$a$,
  $b$in_filter, in_template, in_export, in_form, in_import, import_aliases)$b$,
  $a$coalesce((p_patch ->> 'in_export')::boolean, true), public.rcol_aliases(p_patch -> 'import_aliases'))$a$,
  $b$coalesce((p_patch ->> 'in_export')::boolean, true), coalesce((p_patch ->> 'in_form')::boolean, true), coalesce((p_patch ->> 'in_import')::boolean, true), public.rcol_aliases(p_patch -> 'import_aliases'))$b$,
  $a$  f.in_export := coalesce((p_patch ->> 'in_export')::boolean, f.in_export);
  f.is_active := coalesce((p_patch ->> 'is_active')::boolean, f.is_active);$a$,
  $b$  f.in_export := coalesce((p_patch ->> 'in_export')::boolean, f.in_export);
  f.in_form := coalesce((p_patch ->> 'in_form')::boolean, f.in_form);
  f.in_import := coalesce((p_patch ->> 'in_import')::boolean, f.in_import);
  f.is_active := coalesce((p_patch ->> 'is_active')::boolean, f.is_active);$b$,
  $a$in_template = f.in_template, in_export = f.in_export, is_active = f.is_active,$a$,
  $b$in_template = f.in_template, in_export = f.in_export, in_form = f.in_form, in_import = f.in_import, is_active = f.is_active,$b$]);

-- rcol_json: the audit snapshot of a column carries the two new flags. Patched in place (0954 pattern), anchored and idempotent.
DO $$
DECLARE def text; marker text := '''in_export'', f.in_export,';
BEGIN
  def := pg_get_functiondef('public.rcol_json(public.register_fields)'::regprocedure);
  IF position('''in_form''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_json() has no in_export key to patch'; END IF;
    EXECUTE replace(def, marker, '''in_export'', f.in_export, ''in_form'', f.in_form, ''in_import'', f.in_import,');
  END IF;
END $$;

-- tpl_columns: a field element carries in_import so the template build can grey the column and the import can skip it.
CREATE OR REPLACE FUNCTION tpl_columns(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(CASE WHEN t.e ->> 'kind' = 'field'
      THEN t.e || jsonb_build_object('data_type', (SELECT public.rcol_eff_type(f.field_type, f.options) FROM public.register_fields f WHERE f.register_key = p_register AND f.code = t.e ->> 'code'),
          'in_import', (SELECT f.in_import FROM public.register_fields f WHERE f.register_key = p_register AND f.code = t.e ->> 'code'))
      ELSE t.e END ORDER BY t.o), '[]'::jsonb)
  FROM jsonb_array_elements(public.tpl_columns_core(p_register)) WITH ORDINALITY AS t(e, o)
$$;
ALTER FUNCTION tpl_columns(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION tpl_columns(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tpl_columns(text) TO pmis_definer, pmis_app;
