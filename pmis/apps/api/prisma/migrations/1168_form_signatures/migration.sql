-- 1168_form_signatures (FR-14): signature capture on a generated document. Mirror: db/sql/1168_form_signatures.sql (kept identical to
-- prisma/migrations/1168_form_signatures/migration.sql).
--
-- A signed-in internal user signs a generated document of Library > Forms by drawing or typing, from a phone or a desk. One row records who signed, in which
-- role, when, how and the image; the audit log records the act. The document itself (html, sha256) is never changed. Nothing here decides who may approve:
-- the right to sign is the right the Library already uses for the document (the person who generated it, a holder of the right to generate it for the task,
-- or a System Admin), so no permission is added, widened or moved. Not in this phase: required signers and their order per form (a follow-up named in the PR).

CREATE TABLE library_generated_signatures (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id       uuid NOT NULL REFERENCES library_generated_docs (id) ON DELETE CASCADE,
  signer_id    uuid NOT NULL REFERENCES users (id),
  signer_name  text NOT NULL CHECK (char_length(btrim(signer_name)) BETWEEN 1 AND 200),
  role_label   text NOT NULL CHECK (char_length(btrim(role_label)) BETWEEN 1 AND 120),
  method       text NOT NULL CHECK (method IN ('draw', 'type')),
  image        text CHECK (image IS NULL OR (image LIKE 'data:image/png;base64,%' AND char_length(image) <= 300000)),
  signed_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  region_id    integer NOT NULL,
  CHECK ((method = 'draw') = (image IS NOT NULL)),
  UNIQUE (doc_id, signer_id)
);
COMMENT ON TABLE library_generated_signatures IS '1168 (FR-14): one signature of a user on a generated document (drawn image or typed name, role, time). Written only by lib_sign_generated. Project data, deleted with the document in the data reset.';
CREATE INDEX library_generated_signatures_doc_idx ON library_generated_signatures (doc_id);

ALTER TABLE library_generated_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_generated_signatures FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON library_generated_signatures FOR SELECT USING (app_region_read(false, region_id));

CREATE OR REPLACE FUNCTION lib_signatures_json(p_doc uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'doc_id', s.doc_id, 'signer', public.wfe_user_ref(s.signer_id), 'signer_name', s.signer_name, 'role_label', s.role_label,
    'method', s.method, 'image', s.image, 'signed_at', s.signed_at) ORDER BY s.signed_at, s.id), '[]'::jsonb)
  FROM public.library_generated_signatures s WHERE s.doc_id = p_doc
$$;

CREATE OR REPLACE FUNCTION lib_signatures_list(p_doc uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_doc;
  IF NOT FOUND OR NOT public.app_region_check(g.region_id) THEN PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.'); END IF;
  RETURN jsonb_build_object('doc_id', p_doc, 'signatures', public.lib_signatures_json(p_doc));
END $$;

CREATE OR REPLACE FUNCTION lib_sign_generated(p_doc uuid, p_method text, p_name text, p_role text, p_image text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; me uuid := public.app_actor(); sid uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_doc FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(g.region_id) THEN PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.'); END IF;
  IF NOT (g.generated_by = me OR public.lib_can_generate(g.task_id) OR public.app_actor_is_system_admin()) THEN
    PERFORM public.lib_err('not_eligible_holder', 'Only the person who generated it, or a holder of the right to generate it, signs this document.');
  END IF;
  IF g.status = 'voided' THEN PERFORM public.lib_err('invalid_transition', 'A voided document cannot be signed.'); END IF;
  IF p_method NOT IN ('draw', 'type') THEN PERFORM public.lib_err('invalid', 'The method is draw or type.'); END IF;
  IF p_method = 'draw' AND (p_image IS NULL OR p_image NOT LIKE 'data:image/png;base64,%' OR char_length(p_image) > 300000) THEN PERFORM public.lib_err('invalid', 'A drawn signature is a PNG image of at most 300000 characters.'); END IF;
  IF p_method = 'type' AND p_image IS NOT NULL THEN PERFORM public.lib_err('invalid', 'A typed signature carries no image.'); END IF;
  IF coalesce(btrim(p_name), '') = '' OR coalesce(btrim(p_role), '') = '' THEN PERFORM public.lib_err('invalid', 'The name and the role are required.'); END IF;
  IF EXISTS (SELECT 1 FROM public.library_generated_signatures WHERE doc_id = p_doc AND signer_id = me) THEN PERFORM public.lib_err('invalid_transition', 'You signed this document already.'); END IF;
  INSERT INTO public.library_generated_signatures (doc_id, signer_id, signer_name, role_label, method, image, region_id)
  VALUES (p_doc, me, btrim(p_name), btrim(p_role), p_method, p_image, g.region_id) RETURNING id INTO sid;
  PERFORM public.log_audit_write('library_document_sign', 'library_generated_doc', p_doc::text, NULL,
    jsonb_build_object('signature_id', sid, 'method', p_method, 'signer_name', btrim(p_name), 'role_label', btrim(p_role)), NULL, g.site_id, g.region_id);
  RETURN public.lib_signatures_list(p_doc);
END $$;

DO $$
BEGIN
  ALTER FUNCTION lib_signatures_json(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lib_signatures_list(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lib_sign_generated(uuid, text, text, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lib_signatures_json(uuid), lib_signatures_list(uuid), lib_sign_generated(uuid, text, text, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lib_signatures_json(uuid), lib_signatures_list(uuid), lib_sign_generated(uuid, text, text, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lib_signatures_list(uuid), lib_sign_generated(uuid, text, text, text, text) TO pmis_app;
  END IF;
END $$;

GRANT SELECT, INSERT ON public.library_generated_signatures TO pmis_definer;
GRANT SELECT ON public.library_generated_docs, public.users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- least privilege (owner decision 2026-12-05: owner and admin only, signatures are sensitive): the app role holds no right on this table at all; every read and
    -- write goes through lib_signatures_list / lib_sign_generated, which are owned by pmis_definer and check the document's region, the signer and the generator.
    REVOKE ALL ON library_generated_signatures FROM pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): a signature goes with its document (project data, DELETE, documents part). data_reset_plan() and data_reset_core() are
-- patched in place and idempotently (0620 pattern), never rebuilt from an old base.
DO $$
DECLARE
  def text;
  anchor text := '(''library_generated_docs'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''library_generated_signatures''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the documents delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''library_generated_signatures'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''library_generated_docs'', ''daily_plan_rows'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('library_generated_signatures' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''library_generated_signatures'', ' || marker);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, DELETE ON public.library_generated_signatures TO pmis_reset_owner;
