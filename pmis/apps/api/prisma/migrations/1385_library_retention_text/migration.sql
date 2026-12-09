-- 1385_library_retention_text (Library gaps, consolidated list items 18 and 21; contract 0.15.1385).
-- Mirror: apps/api/prisma/migrations/1385_library_retention_text/migration.sql (kept byte-identical).
--
-- Additive; every part is off until used (no retention rule means nothing is due; the text columns only help search).
--   1. Item 21: the text of a generated form and of a form template is kept normalised beside its HTML (text_norm, a trigger on the
--      html column, a trigram index) so the Library search can find them as it finds uploaded files (document_texts, 0254).
--      Existing rows are filled once here. Nothing about the stored HTML changes.
--   2. Item 18: library_retention, one optional rule per document type (keep N months counted from the upload or the approval date).
--      Written only by admin_save_library_retention (System Admin or an all-regions delegate of document_types edit, reason, audited).
--      No rule row is ever deleted: a rule is switched off by saving it with months null.
--   The read functions of items 18 and 21 (disposal list, stored checksum, generated-form search) are in 1386, apart, because they
--   are EXECUTE grants outside the settings functions.

-- 1. the searchable text of generated forms and templates
ALTER TABLE library_generated_docs ADD COLUMN IF NOT EXISTS text_norm text;
ALTER TABLE library_form_templates ADD COLUMN IF NOT EXISTS text_norm text;

CREATE OR REPLACE FUNCTION library_html_text_norm() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.html IS NULL THEN
    NEW.text_norm := NULL;
  ELSE
    NEW.text_norm := left(public.search_norm(regexp_replace(regexp_replace(NEW.html, '<(script|style)[^>]*>.*?</\1>', ' ', 'gis'), '<[^>]+>', ' ', 'g')), 200000);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_library_generated_text ON library_generated_docs;
CREATE TRIGGER b_library_generated_text BEFORE INSERT OR UPDATE OF html ON library_generated_docs
  FOR EACH ROW EXECUTE FUNCTION library_html_text_norm();
DROP TRIGGER IF EXISTS b_library_template_text ON library_form_templates;
CREATE TRIGGER b_library_template_text BEFORE INSERT OR UPDATE OF html ON library_form_templates
  FOR EACH ROW EXECUTE FUNCTION library_html_text_norm();

UPDATE library_generated_docs SET text_norm = left(public.search_norm(regexp_replace(regexp_replace(html, '<(script|style)[^>]*>.*?</\1>', ' ', 'gis'), '<[^>]+>', ' ', 'g')), 200000) WHERE html IS NOT NULL AND text_norm IS NULL;
UPDATE library_form_templates SET text_norm = left(public.search_norm(regexp_replace(regexp_replace(html, '<(script|style)[^>]*>.*?</\1>', ' ', 'gis'), '<[^>]+>', ' ', 'g')), 200000) WHERE text_norm IS NULL;

CREATE INDEX IF NOT EXISTS library_generated_docs_text_trgm ON library_generated_docs USING gin (text_norm gin_trgm_ops) WHERE text_norm IS NOT NULL;
CREATE INDEX IF NOT EXISTS library_form_templates_text_trgm ON library_form_templates USING gin (text_norm gin_trgm_ops) WHERE text_norm IS NOT NULL;

-- 2. the retention rule of a document type
CREATE TABLE IF NOT EXISTS library_retention (
  doc_type_id   uuid PRIMARY KEY REFERENCES document_types (id) ON DELETE RESTRICT,
  retain_months integer CHECK (retain_months IS NULL OR retain_months BETWEEN 1 AND 1200),
  basis         text NOT NULL DEFAULT 'uploaded' CHECK (basis IN ('uploaded', 'approved')),
  updated_by    uuid REFERENCES users (id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE library_retention IS '1385 (item 18): the optional retention rule of a document type (months from the upload or approval date; null months = no rule). Written only by admin_save_library_retention; never deleted.';
ALTER TABLE library_retention ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_retention FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON library_retention;
CREATE POLICY rls_select ON library_retention FOR SELECT USING (app_has_session() OR app_is_seeding());
GRANT SELECT, INSERT, UPDATE ON library_retention TO pmis_definer;

CREATE OR REPLACE FUNCTION library_retention_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'can_edit', (public.app_actor_is_admin('document_types', 'edit') AND public.app_actor_region_filter('document_types', 'edit') IS NULL),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'doc_type_id', d.id, 'code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar, 'is_active', d.is_active,
        'retain_months', r.retain_months, 'basis', coalesce(r.basis, 'uploaded'), 'version', coalesce(r.version, 0),
        'updated_at', r.updated_at, 'updated_by', r.updated_by) ORDER BY d.code)
      FROM public.document_types d LEFT JOIN public.library_retention r ON r.doc_type_id = d.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_library_retention(p_doc_type uuid, p_months integer, p_basis text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.document_types%ROWTYPE; cur public.library_retention%ROWTYPE; had boolean; errs jsonb := '[]'::jsonb; before jsonb; after jsonb; v_basis text := coalesce(p_basis, 'uploaded');
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.document_types WHERE id = p_doc_type;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document type does not exist.')); END IF;
  IF p_months IS NOT NULL AND (p_months < 1 OR p_months > 1200) THEN
    errs := errs || public.reg_err_item('/retain_months', 'out_of_range', 'Null (no rule) or 1 to 1200 months.');
  END IF;
  IF v_basis NOT IN ('uploaded', 'approved') THEN
    errs := errs || public.reg_err_item('/basis', 'invalid', 'uploaded or approved.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT * INTO cur FROM public.library_retention WHERE doc_type_id = p_doc_type FOR UPDATE;
  had := FOUND;
  IF p_version IS NOT NULL AND p_version <> CASE WHEN had THEN cur.version ELSE 0 END THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF had AND cur.retain_months IS NOT DISTINCT FROM p_months AND cur.basis = v_basis THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The retention rule already holds these values.'));
  END IF;
  IF NOT had AND p_months IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The document type has no retention rule to switch off.'));
  END IF;
  before := jsonb_build_object('retain_months', CASE WHEN had THEN cur.retain_months END, 'basis', CASE WHEN had THEN cur.basis END);
  IF had THEN
    UPDATE public.library_retention SET retain_months = p_months, basis = v_basis, updated_by = public.app_actor(), updated_at = clock_timestamp(), version = version + 1
      WHERE doc_type_id = p_doc_type;
  ELSE
    INSERT INTO public.library_retention (doc_type_id, retain_months, basis, updated_by) VALUES (p_doc_type, p_months, v_basis, public.app_actor());
  END IF;
  after := jsonb_build_object('retain_months', p_months, 'basis', v_basis);
  PERFORM public.log_audit_write('library_retention_update', 'document_type', d.code, before, after, btrim(p_reason));
  RETURN (SELECT x FROM jsonb_array_elements(public.library_retention_json() -> 'items') x WHERE x ->> 'doc_type_id' = p_doc_type::text);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['library_retention_json()', 'admin_save_library_retention(uuid,integer,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['library_retention_json()', 'admin_save_library_retention(uuid,integer,text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): library_retention is KEEP (the retention classes of the library). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''library_retention''' IN def) = 0 THEN
    IF position('''company_score_config''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor company_score_config was not found'; END IF;
    def := replace(def, '''company_score_config''', '''company_score_config'', ''library_retention''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.library_retention TO pmis_reset_owner;
