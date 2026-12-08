-- 1525_document_text_generated: WH-21 part 1 - the search index of document contents (0254) also covers the generated forms and the form templates:
-- document_texts gains a source kind (file | generated | template) instead of only files. file_id and slot_id go nullable, generated_id and template_id
-- are added with exactly-one-source and slot-only-for-files checks, and the primary key moves to a surrogate id so a row can name any one source.
-- The two put functions for generated forms and templates refuse any caller whose signed context (app_ctx()) does not name the job document_text_index_library.
-- Row level security: each source branch of rls_select defers to the source table's own forced RLS (document_slots for files, the region read of
-- library_generated_docs, the session read of library_form_templates). Writes stay definer-only; nothing is deleted by hand (a row goes with its source).
-- Additive on data; it alters document_texts (nullable relaxation, two columns, two checks, surrogate key, policy recreation). No table or permission
-- change beyond the marked grants block for the four new functions below.
-- Mirror: apps/api/prisma/migrations/1525_document_text_generated/migration.sql (kept byte-identical).

ALTER TABLE document_texts ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE document_texts DROP CONSTRAINT IF EXISTS document_texts_pkey;
ALTER TABLE document_texts ADD PRIMARY KEY (id);
ALTER TABLE document_texts ALTER COLUMN file_id DROP NOT NULL;
ALTER TABLE document_texts ALTER COLUMN slot_id DROP NOT NULL;
ALTER TABLE document_texts ADD COLUMN IF NOT EXISTS generated_id uuid REFERENCES library_generated_docs (id) ON DELETE CASCADE;
ALTER TABLE document_texts ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES library_form_templates (id) ON DELETE CASCADE;
ALTER TABLE document_texts ADD CONSTRAINT document_texts_one_source CHECK (num_nonnulls(file_id, generated_id, template_id) = 1);
ALTER TABLE document_texts ADD CONSTRAINT document_texts_slot_for_files CHECK ((file_id IS NOT NULL) = (slot_id IS NOT NULL));
ALTER TABLE document_texts ADD CONSTRAINT document_texts_file_uniq UNIQUE (file_id);
ALTER TABLE document_texts ADD CONSTRAINT document_texts_generated_uniq UNIQUE (generated_id);
ALTER TABLE document_texts ADD CONSTRAINT document_texts_template_uniq UNIQUE (template_id);

-- One select policy; each branch is exactly the source table's own read rule (the inner tables force their own RLS for the querying role).
DROP POLICY IF EXISTS rls_select ON document_texts;
CREATE POLICY rls_select ON document_texts FOR SELECT USING (
  (slot_id IS NOT NULL AND EXISTS (SELECT 1 FROM document_slots p WHERE p.id = slot_id))
  OR (generated_id IS NOT NULL AND EXISTS (SELECT 1 FROM library_generated_docs g WHERE g.id = generated_id))
  OR (template_id IS NOT NULL AND EXISTS (SELECT 1 FROM library_form_templates mt WHERE mt.id = template_id))
);
-- No insert, update or delete policy: only the definer functions (BYPASSRLS owner) write.

-- Generated forms still to index: a stored, non-voided file (html attached) with no text row yet (or a failed one older than a day).
CREATE OR REPLACE FUNCTION document_text_pending_generated(p_limit integer)
RETURNS TABLE (generated_id uuid, html text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.id, g.html
  FROM public.library_generated_docs g
  LEFT JOIN public.document_texts t ON t.generated_id = g.id
  WHERE g.html IS NOT NULL AND (t.generated_id IS NULL OR (t.status = 'failed' AND t.extracted_at < now() - interval '1 day'))
  ORDER BY g.generated_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

-- Form templates still to index: every template version with no text row yet (or a failed one older than a day).
CREATE OR REPLACE FUNCTION document_text_pending_templates(p_limit integer)
RETURNS TABLE (template_id uuid, html text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT mt.id, mt.html
  FROM public.library_form_templates mt
  LEFT JOIN public.document_texts t ON t.template_id = mt.id
  WHERE t.template_id IS NULL OR (t.status = 'failed' AND t.extracted_at < now() - interval '1 day')
  ORDER BY mt.created_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

-- The only writers for the new sources, next to document_text_put for files. The text is normalised here with search_norm() so that search and index agree.
CREATE OR REPLACE FUNCTION document_text_put_generated(p_generated uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_norm text;
BEGIN
  -- grant-gate: signed job context. The library text index job is the only caller: the signed context (app_ctx(), set by app_begin) must name job_name document_text_index_library; a plain setting, a signed-in session or another job cannot.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index_library' THEN RAISE EXCEPTION 'document_text_put_generated: runs only as the document_text_index_library background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('done', 'empty', 'unsupported', 'too_large', 'failed') THEN RAISE EXCEPTION 'document_text_put_generated: bad status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.library_generated_docs WHERE id = p_generated) THEN RETURN; END IF;
  v_norm := CASE WHEN p_status = 'done' THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  INSERT INTO public.document_texts (generated_id, status, text_norm, chars, extracted_at)
  VALUES (p_generated, p_status, v_norm, length(v_norm), now())
  ON CONFLICT (generated_id) DO UPDATE SET status = EXCLUDED.status, text_norm = EXCLUDED.text_norm, chars = EXCLUDED.chars, extracted_at = EXCLUDED.extracted_at;
END $$;

CREATE OR REPLACE FUNCTION document_text_put_template(p_template uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_norm text;
BEGIN
  -- grant-gate: signed job context. The library text index job is the only caller: the signed context (app_ctx(), set by app_begin) must name job_name document_text_index_library; a plain setting, a signed-in session or another job cannot.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index_library' THEN RAISE EXCEPTION 'document_text_put_template: runs only as the document_text_index_library background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('done', 'empty', 'unsupported', 'too_large', 'failed') THEN RAISE EXCEPTION 'document_text_put_template: bad status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.library_form_templates WHERE id = p_template) THEN RETURN; END IF;
  v_norm := CASE WHEN p_status = 'done' THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  INSERT INTO public.document_texts (template_id, status, text_norm, chars, extracted_at)
  VALUES (p_template, p_status, v_norm, length(v_norm), now())
  ON CONFLICT (template_id) DO UPDATE SET status = EXCLUDED.status, text_norm = EXCLUDED.text_norm, chars = EXCLUDED.chars, extracted_at = EXCLUDED.extracted_at;
END $$;

-- Settings > Documents > Search index: the counts gain the generated and template sources (System Admin only, as before).
CREATE OR REPLACE FUNCTION document_text_status_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'search index: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'indexed', (SELECT count(*) FROM public.document_texts WHERE status = 'done'),
    'empty', (SELECT count(*) FROM public.document_texts WHERE status = 'empty'),
    'unsupported', (SELECT count(*) FROM public.document_texts WHERE status = 'unsupported'),
    'too_large', (SELECT count(*) FROM public.document_texts WHERE status = 'too_large'),
    'failed', (SELECT count(*) FROM public.document_texts WHERE status = 'failed'),
    'pending', (SELECT count(*) FROM public.document_files f JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
                LEFT JOIN public.document_texts t ON t.file_id = f.id WHERE f.is_current AND f.storage_key IS NOT NULL AND t.file_id IS NULL),
    'indexed_generated', (SELECT count(*) FROM public.document_texts WHERE generated_id IS NOT NULL AND status = 'done'),
    'pending_generated', (SELECT count(*) FROM public.library_generated_docs g LEFT JOIN public.document_texts t ON t.generated_id = g.id
                WHERE g.html IS NOT NULL AND t.generated_id IS NULL),
    'indexed_templates', (SELECT count(*) FROM public.document_texts WHERE template_id IS NOT NULL AND status = 'done'),
    'pending_templates', (SELECT count(*) FROM public.library_form_templates mt LEFT JOIN public.document_texts t ON t.template_id = mt.id
                WHERE t.template_id IS NULL),
    'last_extracted_at', (SELECT max(extracted_at) FROM public.document_texts));
END $$;

-- ===== GRANTS (WH-21: new EXECUTE grants for the four new functions - reported to main 2026-12-01) =====
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_text_pending_generated(integer)', 'document_text_pending_templates(integer)', 'document_text_put_generated(uuid,text,text)', 'document_text_put_template(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION document_text_pending_generated(integer), document_text_pending_templates(integer), document_text_put_generated(uuid, text, text), document_text_put_template(uuid, text, text) TO pmis_app;
  END IF;
END $$;
-- ===== END GRANTS =====

-- The verify action of a stored file (WH-21 part 2) is written to the audit through doc_audit(), which only accepts allow-listed actions. Patch the
-- stored text in place (idempotent, owner/grants/settings of the function stay) so document_file_verify joins the list.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.doc_audit(text, text, text, uuid, integer, jsonb)'::regprocedure);
  IF position('document_file_verify' IN def) = 0 THEN
    IF position('''document_zip_download'')' IN def) = 0 THEN RAISE EXCEPTION 'doc_audit: allow-list anchor not found'; END IF;
    EXECUTE replace(def, '''document_zip_download'')', '''document_zip_download'', ''document_file_verify'')');
  END IF;
END $$;
