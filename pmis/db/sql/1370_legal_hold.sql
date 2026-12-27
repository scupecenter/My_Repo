-- 1370_legal_hold (item 19 of the consolidated proposals of 2026-12-01): a legal hold on one document file or on a whole site.
-- Mirror: db/sql/1370_legal_hold.sql (kept identical to prisma/migrations/1370_legal_hold/migration.sql).
-- Spec: docs/spec/legal-hold.md.
--
--   1. legal_holds (project data): one row per hold, with the reason, who placed it and when, and who released it and when. A hold is never deleted: releasing it
--      records the release. Written only through legal_hold_place and legal_hold_release (System Admin, or an all-regions delegate of document_types edit; a reason;
--      audited). Read through legal_holds_list (the same people). The table is never granted to the app role.
--   2. The block, enforced in the database so no code path can skip it: while a hold is active, a stored file cannot be withdrawn (voided) and cannot be moved to
--      another slot (a hold on a file covers all versions of its file group; a hold on a site covers every file in the slots of that site, and no file moves into them),
--      and a Library generated document of a held site cannot be voided. The answer is wf:legal_hold (HTTP 409 legal_hold). A new version may still be uploaded:
--      the original stays. Nothing else changes: no role, grant or permission is added (the doors reuse the existing document_types edit delegation).
--   3. Data reset (0152): legal_holds is KEEP (a hold carries no foreign key to files or sites, so a reset is never blocked by it).
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, owner pmis_definer, EXECUTE revoked from PUBLIC; pmis_app executes the three doors only.
-- Idempotent where it can be: IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS.

CREATE TABLE legal_holds (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope          text NOT NULL CHECK (scope IN ('file', 'site')),
  file_id        uuid,
  site_id        uuid,
  region_id      integer,
  reason         text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  placed_by      uuid NOT NULL REFERENCES users (id),
  placed_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_by    uuid REFERENCES users (id),
  released_at    timestamptz,
  release_reason text CHECK (release_reason IS NULL OR char_length(btrim(release_reason)) BETWEEN 3 AND 1000),
  CHECK ((scope = 'file' AND file_id IS NOT NULL) OR (scope = 'site' AND site_id IS NOT NULL AND file_id IS NULL)),
  CHECK ((released_at IS NULL) = (released_by IS NULL AND release_reason IS NULL))
);
COMMENT ON TABLE legal_holds IS '1370: a legal hold on one document file (all versions of its group) or on a whole site. Never deleted; written only by legal_hold_place / legal_hold_release.';
CREATE UNIQUE INDEX legal_holds_one_active_file ON legal_holds (file_id) WHERE scope = 'file' AND released_at IS NULL;
CREATE UNIQUE INDEX legal_holds_one_active_site ON legal_holds (site_id) WHERE scope = 'site' AND released_at IS NULL;
CREATE INDEX legal_holds_active_idx ON legal_holds (scope, placed_at DESC) WHERE released_at IS NULL;

ALTER TABLE legal_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON legal_holds FOR SELECT USING (region_id IS NULL OR app_region_read(false, region_id));
GRANT SELECT, INSERT, UPDATE ON legal_holds TO pmis_definer;
GRANT SELECT ON document_files, document_slots, sites, users, library_generated_docs TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON legal_holds FROM sham_app, pmis_app;
  END IF;
END $$;

-- The active hold that covers a file (its own group, or its site), or a site: the hold id, else NULL.
-- Exception to the reader-door rule (accepted): invoker trigger callers (document_files, library_generated_docs, reset owner) need it with no actor; it returns a hold uuid only.
CREATE OR REPLACE FUNCTION doc_legal_hold_on_file(p_file uuid, p_slot uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.id FROM public.legal_holds h
  WHERE h.released_at IS NULL
    AND ((h.scope = 'file' AND EXISTS (SELECT 1 FROM public.document_files hf WHERE hf.id = h.file_id
                                        AND hf.file_group_id = (SELECT x.file_group_id FROM public.document_files x WHERE x.id = p_file)))
      OR (h.scope = 'site' AND h.site_id = (SELECT s.site_id FROM public.document_slots s WHERE s.id = p_slot)))
  ORDER BY h.placed_at LIMIT 1
$$;

-- Exception to the reader-door rule (accepted): invoker trigger callers (document_files, library_generated_docs, reset owner) need it with no actor; it returns a hold uuid only.
CREATE OR REPLACE FUNCTION doc_legal_hold_on_site(p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.id FROM public.legal_holds h WHERE h.released_at IS NULL AND h.scope = 'site' AND h.site_id = p_site ORDER BY h.placed_at LIMIT 1
$$;

-- The block on a stored file: withdraw (void) and move. Runs as the caller (like doc_files_guard), so the reset owner can be recognised.
CREATE OR REPLACE FUNCTION doc_legal_hold_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE hold uuid;
BEGIN
  IF (NEW.withdrawn_at IS NOT NULL AND OLD.withdrawn_at IS NULL) OR NEW.slot_id IS DISTINCT FROM OLD.slot_id THEN
    hold := public.doc_legal_hold_on_file(OLD.id, OLD.slot_id);
    IF hold IS NULL AND NEW.slot_id IS DISTINCT FROM OLD.slot_id THEN hold := public.doc_legal_hold_on_file(OLD.id, NEW.slot_id); END IF;
    IF hold IS NOT NULL THEN
      PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'This file is under a legal hold: it cannot be withdrawn or moved until the hold is released.', 'hold_id', hold));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS document_files_legal_hold ON document_files;
CREATE TRIGGER document_files_legal_hold BEFORE UPDATE OF slot_id, withdrawn_at ON document_files FOR EACH ROW EXECUTE FUNCTION doc_legal_hold_guard();

-- The block on voiding a generated Library document of a held site.
CREATE OR REPLACE FUNCTION lib_legal_hold_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE hold uuid;
BEGIN
  IF NEW.status = 'voided' AND OLD.status IS DISTINCT FROM 'voided' THEN
    hold := public.doc_legal_hold_on_site(OLD.site_id);
    IF hold IS NOT NULL THEN
      PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'This site is under a legal hold: its documents cannot be voided until the hold is released.', 'hold_id', hold));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS library_generated_docs_legal_hold ON library_generated_docs;
CREATE TRIGGER library_generated_docs_legal_hold BEFORE UPDATE OF status ON library_generated_docs FOR EACH ROW EXECUTE FUNCTION lib_legal_hold_guard();

CREATE OR REPLACE FUNCTION legal_hold_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', h.id, 'scope', h.scope, 'status', CASE WHEN h.released_at IS NULL THEN 'active' ELSE 'released' END,
    'file_id', h.file_id, 'file_name', f.original_name, 'doc_code', dt.code,
    'site_id', h.site_id, 'site_code', si.site_code, 'region_id', h.region_id,
    'reason', h.reason, 'placed_by', public.wfe_user_ref(h.placed_by), 'placed_at', h.placed_at,
    'release_reason', h.release_reason, 'released_by', public.wfe_user_ref(h.released_by), 'released_at', h.released_at)
  FROM public.legal_holds h
  LEFT JOIN public.document_files f ON f.id = h.file_id
  LEFT JOIN public.document_slots sl ON sl.id = f.slot_id
  LEFT JOIN public.document_types dt ON dt.id = sl.doc_type_id
  LEFT JOIN public.sites si ON si.id = h.site_id
  WHERE h.id = p_id
$$;

CREATE OR REPLACE FUNCTION legal_hold_place(p_scope text, p_target uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.document_files%ROWTYPE; s public.document_slots%ROWTYPE; si public.sites%ROWTYPE; hid uuid; res jsonb; v_site uuid; v_region int;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope = 'file' THEN
    SELECT * INTO f FROM public.document_files WHERE id = p_target;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The file does not exist.')); END IF;
    SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id;
    v_site := s.site_id; v_region := s.region_id;
    IF EXISTS (SELECT 1 FROM public.legal_holds h JOIN public.document_files hf ON hf.id = h.file_id
               WHERE h.released_at IS NULL AND h.scope = 'file' AND hf.file_group_id = f.file_group_id) THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This file is under a legal hold already.'));
    END IF;
  ELSIF p_scope = 'site' THEN
    SELECT * INTO si FROM public.sites WHERE id = p_target;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
    v_site := si.id; v_region := si.region_id;
    IF public.doc_legal_hold_on_site(si.id) IS NOT NULL THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This site is under a legal hold already.'));
    END IF;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'not_in_list', 'file or site.')));
  END IF;
  INSERT INTO public.legal_holds (scope, file_id, site_id, region_id, reason, placed_by)
  VALUES (p_scope, CASE WHEN p_scope = 'file' THEN p_target END, CASE WHEN p_scope = 'site' THEN p_target ELSE v_site END, v_region, btrim(p_reason), public.app_actor())
  RETURNING id INTO hid;
  res := public.legal_hold_json(hid);
  PERFORM public.log_audit_write('legal_hold_place', 'legal_hold', hid::text, NULL, res, btrim(p_reason), v_site, v_region);
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION legal_hold_release(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h public.legal_holds%ROWTYPE; before jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO h FROM public.legal_holds WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The hold does not exist.')); END IF;
  IF h.released_at IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The hold is released already.')); END IF;
  before := public.legal_hold_json(p_id);
  UPDATE public.legal_holds SET released_at = clock_timestamp(), released_by = public.app_actor(), release_reason = btrim(p_reason) WHERE id = p_id;
  res := public.legal_hold_json(p_id);
  PERFORM public.log_audit_write('legal_hold_release', 'legal_hold', p_id::text, before, res, btrim(p_reason), h.site_id, h.region_id);
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION legal_holds_list(p_status text DEFAULT 'active', p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  IF p_status NOT IN ('active', 'released', 'all') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'not_in_list', 'active, released or all.')));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.legal_hold_json(x.id) ORDER BY x.placed_at DESC)
    FROM (SELECT h.id, h.placed_at FROM public.legal_holds h
          WHERE p_status = 'all' OR (p_status = 'active' AND h.released_at IS NULL) OR (p_status = 'released' AND h.released_at IS NOT NULL)
          ORDER BY h.placed_at DESC LIMIT greatest(1, least(coalesce(p_limit, 200), 500))) x), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_legal_hold_on_file(uuid,uuid)', 'doc_legal_hold_on_site(uuid)', 'legal_hold_json(uuid)', 'legal_hold_place(text,uuid,text)',
                           'legal_hold_release(uuid,text)', 'legal_holds_list(text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- the block runs as the caller: the definer doors, the app role and the reset owner may ask whether a hold exists (the answer is a hold id only)
  GRANT EXECUTE ON FUNCTION doc_legal_hold_on_file(uuid, uuid), doc_legal_hold_on_site(uuid) TO pmis_reset_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_legal_hold_on_file(uuid, uuid), doc_legal_hold_on_site(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION legal_hold_place(text, uuid, text), legal_hold_release(uuid, text), legal_holds_list(text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): legal_holds is KEEP. data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''legal_holds''' IN def) = 0 THEN
    IF position('''company_score_config''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor company_score_config was not found'; END IF;
    def := replace(def, '''company_score_config''', '''company_score_config'', ''legal_holds''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.legal_holds TO pmis_reset_owner;

-- Data reset and legal holds (item 19, option: block): a reset that would delete held evidence defeats the hold, so a real reset (not the
-- dry run) is refused while any active hold exists. data_reset_core is patched in place (0361 pattern, anchor: the one-reset-at-a-time comment), never redefined.
DO $$
DECLARE def text; anchor text := '-- one reset at a time, the script and Settings alike';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('legal_holds' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the anchor was not found'; END IF;
    def := replace(def, anchor, 'IF p_execute AND EXISTS (SELECT 1 FROM public.legal_holds h WHERE h.released_at IS NULL) THEN
      RAISE EXCEPTION ''reset-project-data: a legal hold is active; release every legal hold in Settings > Documents > Legal holds first''
        USING ERRCODE = ''object_in_use'';
    END IF;
    ' || anchor);
    EXECUTE def;
  END IF;
END $$;
