-- 1453_document_signoff (ENG-15, contract 0.15.1453). Electronic sign-off with a stamp on a COPY of a document. DRAFT: off by default.
-- Mirror: db/sql/1453_document_signoff.sql (kept byte-identical to prisma/migrations/1453_document_signoff/migration.sql).
--
--   1. Permission action `sign_documents` (the grid row "doc.sign"): added to the "PermissionAction" enum. Nobody holds it by default; a System Admin grants it per profile and region
--      in the permission grid. The value is not used in this transaction (only inside function bodies that run later).
--   2. Setting `docs.signoff` = {"version": 0, "enabled": false, "steps": 2, "corner": "bottom_right", "page": "last"}. While `enabled` is false nobody can sign and the screens show nothing.
--      Guarded (settings_guarded_keys); changes only through admin_save_signoff_settings (System Admin, reason, step-up, If-Match, audit). signoff_settings_json() reads it (non-secret).
--   3. Table document_signoffs: INSERT-ONLY. A sign-off is a row; a revoke is a new row that points at the row it revokes. No UPDATE, no DELETE (trigger and no grant).
--      The signer, the name, the employee id and the time come from the session in the trigger, never from the request. Row level security: a row is read in the regions the caller can see;
--      a row is inserted only by its own signer and only with `sign_documents` for the region of the document (System Admin counts).
--      Order: level 1 first, then level 2 by another person; a level is never signed twice while the first is active; a level-1 sign-off is revoked only after level 2 is revoked.
--      A revoke is by the signer or a System Admin and needs a reason. Signing needs a step-up. Photos are refused.
--      A sign-off row and its copy are read only by people who can read the document itself (signoff_doc_visible). A revoke by the signer or a System Admin needs no sign_documents right and no live document.
--   4. The signed COPY (the original file is never touched) is kept as an object in storage; the row holds its key and hash. pmis_app gets SELECT and INSERT on the table, nothing else.
-- New rights: SELECT and INSERT on document_signoffs for the application role, and EXECUTE on the two settings functions. No existing role, row-level rule or grant changes.
SELECT set_config('app.region_ids', '*', true);

ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'sign_documents';

INSERT INTO settings (key, value, description, updated_at)
VALUES ('docs.signoff', '{"version": 0, "enabled": false, "steps": 2, "corner": "bottom_right", "page": "last"}'::jsonb,
        'Electronic sign-off with a stamp on a copy of a document: the switch (off by default) and the stamp choices (see migration 1453).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DROP TRIGGER IF EXISTS b_settings_signoff ON settings;
DROP TRIGGER IF EXISTS b_settings_signoff_update ON settings;
DROP TRIGGER IF EXISTS b_settings_signoff_delete ON settings;
CREATE TRIGGER b_settings_signoff BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'docs.signoff') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_signoff_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'docs.signoff' OR NEW.key = 'docs.signoff') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_signoff_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'docs.signoff') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION signoff_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'steps', coalesce((s.value ->> 'steps')::int, 2),
    'corner', coalesce(s.value ->> 'corner', 'bottom_right'),
    'page', coalesce(s.value ->> 'page', 'last'),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  INTO r FROM public.settings s WHERE s.key = 'docs.signoff';
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION admin_save_signoff_settings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'document sign-off: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'docs.signoff' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'docs.signoff';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'steps', 'corner', 'page') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'steps') IS DISTINCT FROM 'number' OR (p_config ->> 'steps') NOT IN ('1', '2') THEN errs := errs || public.reg_err_item('/steps', 'invalid', '1 or 2.'); END IF;
  IF jsonb_typeof(p_config -> 'corner') IS DISTINCT FROM 'string' OR (p_config ->> 'corner') NOT IN ('bottom_right', 'bottom_left') THEN errs := errs || public.reg_err_item('/corner', 'invalid', 'bottom_right or bottom_left.'); END IF;
  IF jsonb_typeof(p_config -> 'page') IS DISTINCT FROM 'string' OR (p_config ->> 'page') NOT IN ('first', 'last') THEN errs := errs || public.reg_err_item('/page', 'invalid', 'first or last.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.signoff_settings_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('docs.signoff', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'steps', p_config -> 'steps', 'corner', p_config -> 'corner', 'page', p_config -> 'page'),
          'Electronic sign-off with a stamp on a copy of a document: the switch (off by default) and the stamp choices (see migration 1453).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.signoff_settings_json();
  PERFORM public.log_audit_write('docs_signoff_settings_update', 'setting', 'docs.signoff', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The table. Insert-only.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE document_signoffs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event          text NOT NULL CHECK (event IN ('sign', 'revoke')),
  doc_kind       text NOT NULL CHECK (doc_kind IN ('file', 'generated')),
  doc_ref        uuid NOT NULL,
  site_id        uuid NOT NULL,
  region_id      integer NOT NULL,
  level          integer NOT NULL CHECK (level IN (1, 2)),
  revokes_id     uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT,
  signer_id      uuid NOT NULL REFERENCES users (id),
  signer_name    text NOT NULL,
  signer_employee_id text,
  reason         text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  source_sha256  text NOT NULL,
  copy_key       text,
  copy_sha256    text,
  copy_kind      text CHECK (copy_kind IN ('stamped', 'certificate')),
  copy_size      bigint CHECK (copy_size IS NULL OR copy_size > 0),
  created_at     timestamptz(6) NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT document_signoffs_shape CHECK (
    (event = 'sign' AND revokes_id IS NULL AND copy_key IS NOT NULL AND copy_sha256 IS NOT NULL AND copy_kind IS NOT NULL AND copy_size IS NOT NULL)
    OR (event = 'revoke' AND revokes_id IS NOT NULL AND copy_key IS NULL AND copy_sha256 IS NULL AND copy_kind IS NULL AND copy_size IS NULL AND char_length(btrim(coalesce(reason, ''))) >= 3))
);
CREATE INDEX document_signoffs_doc_idx ON document_signoffs (doc_kind, doc_ref, created_at);
CREATE UNIQUE INDEX document_signoffs_one_revoke_idx ON document_signoffs (revokes_id) WHERE revokes_id IS NOT NULL;
REVOKE ALL ON document_signoffs FROM PUBLIC;
GRANT SELECT, INSERT ON document_signoffs TO pmis_app;
GRANT SELECT ON document_signoffs TO pmis_definer;
GRANT SELECT ON public.document_files, public.document_slots, public.library_generated_docs, public.register_definitions, public.users TO pmis_definer;

-- Where a document is (site, region, task) and which grid module judges the right to sign it. NULL when the document is not visible to the caller (the same session region set as RLS)
-- or is not signable (a withdrawn or old version, a voided document).
CREATE OR REPLACE FUNCTION signoff_doc(p_kind text, p_ref uuid) RETURNS TABLE (site_id uuid, region_id integer, task_id uuid, module_key text, mime text, sha256 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_kind = 'file' THEN
    RETURN QUERY SELECT s.site_id, s.region_id, s.task_id,
        CASE WHEN s.register_key IS NOT NULL THEN coalesce((SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = s.register_key), 'registers') ELSE 'sites.documents' END, f.mime_type, f.sha256
      FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id
      WHERE f.id = p_ref AND f.is_current AND f.withdrawn_at IS NULL AND public.app_region_check(s.region_id);
  ELSIF p_kind = 'generated' THEN
    RETURN QUERY SELECT g.site_id, g.region_id, g.task_id, 'library.archive'::text, 'text/html'::text, coalesce(g.sha256, encode(sha256(convert_to(coalesce(g.html, g.data::text), 'UTF8')), 'hex'))
      FROM public.library_generated_docs g WHERE g.id = p_ref AND g.status = 'generated' AND public.app_region_check(g.region_id);
  END IF;
END $$;

-- May the caller sign this document? The grid right sign_documents for the region of the document (System Admin and all-region grants count).
CREATE OR REPLACE FUNCTION signoff_actor_may(p_kind text, p_ref uuid, p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d record; regs int[];
BEGIN
  SELECT * INTO d FROM public.signoff_doc(p_kind, p_ref);
  IF d.site_id IS NULL OR d.region_id IS DISTINCT FROM p_region THEN RETURN false; END IF;
  regs := public.wf_actor_regions(d.module_key, 'sign_documents'::"PermissionAction");
  RETURN regs IS NULL OR p_region = ANY (regs);
END $$;

-- May the caller SEE this document? The document's own read rule (the policies of document_slots and library_generated_docs: app_region_read), whether or not the file is still the current
-- version, so the history of a replaced or withdrawn document stays readable to the people who can read the document. It decides who reads a sign-off row and its signed copy.
CREATE OR REPLACE FUNCTION signoff_doc_visible(p_kind text, p_ref uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RETURN false; END IF;  -- door rule: a signed-in person or a signed job; a row policy helper answers false, it never raises
  IF p_kind = 'file' THEN
    RETURN EXISTS (SELECT 1 FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id WHERE f.id = p_ref AND public.app_region_read(s.is_global, s.region_id));
  ELSIF p_kind = 'generated' THEN
    RETURN EXISTS (SELECT 1 FROM public.library_generated_docs g WHERE g.id = p_ref AND public.app_region_read(false, g.region_id));
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION document_signoffs_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d record; st jsonb; steps int; tl int; tgt public.document_signoffs; l1 public.document_signoffs; l2 public.document_signoffs; u record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'document_signoffs is insert-only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.doc_ref::text));
  st := public.signoff_settings_json();
  IF NOT coalesce((st ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('feature_off'); END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT x.display_name, x.employee_id INTO u FROM public.users x WHERE x.id = a;
  NEW.signer_id := a; NEW.signer_name := coalesce(u.display_name, ''); NEW.signer_employee_id := u.employee_id;
  NEW.created_at := now();
  IF NEW.event = 'sign' THEN
    SELECT * INTO d FROM public.signoff_doc(NEW.doc_kind, NEW.doc_ref);
    IF d.site_id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document does not exist or cannot be signed.')); END IF;
    IF d.mime LIKE 'image/%' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/doc_ref', 'not_supported', 'A photo is not signed.'))); END IF;
    IF NOT public.signoff_actor_may(NEW.doc_kind, NEW.doc_ref, d.region_id) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the sign-off right for this region.')); END IF;
    NEW.site_id := d.site_id; NEW.region_id := d.region_id; NEW.source_sha256 := d.sha256;
    steps := coalesce((st ->> 'steps')::int, 2);
    IF d.task_id IS NOT NULL THEN tl := public.wf_task_levels(d.task_id); IF tl IS NOT NULL THEN steps := least(steps, greatest(tl, 1)); END IF; END IF;
  ELSE
    -- A revoke needs neither the sign_documents right nor a document that can still be signed (a withdrawn or replaced file, a voided document): the signer may always revoke their own
    -- sign-off, and so may a System Admin. The site, region and hash come from the row being revoked.
    SELECT * INTO tgt FROM public.document_signoffs s WHERE s.id = NEW.revokes_id;
    IF tgt.id IS NULL OR tgt.event <> 'sign' OR tgt.doc_kind <> NEW.doc_kind OR tgt.doc_ref <> NEW.doc_ref THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sign-off does not exist.')); END IF;
    NEW.site_id := tgt.site_id; NEW.region_id := tgt.region_id; NEW.source_sha256 := tgt.source_sha256;
  END IF;
  SELECT * INTO l1 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 1
    AND NOT EXISTS (SELECT 1 FROM public.document_signoffs r WHERE r.revokes_id = s.id) ORDER BY s.created_at DESC LIMIT 1;
  SELECT * INTO l2 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 2
    AND NOT EXISTS (SELECT 1 FROM public.document_signoffs r WHERE r.revokes_id = s.id) ORDER BY s.created_at DESC LIMIT 1;
  IF NEW.event = 'sign' THEN
    IF NEW.level > steps THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This document needs fewer sign-offs.')); END IF;
    IF NEW.level = 1 AND l1.id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 is already signed.')); END IF;
    IF NEW.level = 2 THEN
      IF l1.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 signs first.')); END IF;
      IF l2.id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is already signed.')); END IF;
      IF l1.signer_id = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is signed by another person.')); END IF;
    END IF;
    IF NEW.copy_key !~ '^signoff/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/copy_key', 'invalid', 'Not a copy key.'))); END IF;
  ELSE
    SELECT * INTO tgt FROM public.document_signoffs s WHERE s.id = NEW.revokes_id;
    IF tgt.id IS NULL OR tgt.event <> 'sign' OR tgt.doc_kind <> NEW.doc_kind OR tgt.doc_ref <> NEW.doc_ref THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sign-off does not exist.')); END IF;
    IF tgt.signer_id <> a AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the signer or a System Admin revokes a sign-off.')); END IF;
    IF tgt.level = 1 AND l2.id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Revoke level 2 first.')); END IF;
    NEW.level := tgt.level;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a_document_signoffs_guard BEFORE INSERT OR UPDATE OR DELETE ON document_signoffs FOR EACH ROW EXECUTE FUNCTION document_signoffs_guard();

CREATE OR REPLACE FUNCTION document_signoffs_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.log_audit_write(CASE WHEN NEW.event = 'sign' THEN 'document_signoff' ELSE 'document_signoff_revoke' END, 'document', NEW.doc_ref::text, NULL,
    jsonb_build_object('signoff_id', NEW.id, 'kind', NEW.doc_kind, 'level', NEW.level, 'copy_kind', NEW.copy_kind, 'source_sha256', NEW.source_sha256, 'copy_sha256', NEW.copy_sha256, 'revokes', NEW.revokes_id),
    NEW.reason, NEW.site_id, NEW.region_id);
  RETURN NULL;
END $$;
CREATE TRIGGER z_document_signoffs_audit AFTER INSERT ON document_signoffs FOR EACH ROW EXECUTE FUNCTION document_signoffs_audit();

ALTER TABLE document_signoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_signoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON document_signoffs FOR SELECT USING (app_region_check(region_id) AND signoff_doc_visible(doc_kind, doc_ref));
CREATE POLICY rls_insert ON document_signoffs FOR INSERT WITH CHECK (signer_id = app_actor() AND app_region_check(region_id) AND (event = 'revoke' OR signoff_actor_may(doc_kind, doc_ref, region_id)));

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['signoff_settings_json()', 'admin_save_signoff_settings(jsonb, text, integer)', 'signoff_doc(text, uuid)', 'signoff_actor_may(text, uuid, integer)', 'signoff_doc_visible(text, uuid)', 'document_signoffs_guard()', 'document_signoffs_audit()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION signoff_settings_json(), admin_save_signoff_settings(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION signoff_actor_may(text, uuid, integer), signoff_doc_visible(text, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): document_signoffs is KEEP (insert-only sign-off evidence). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''document_signoffs''' IN def) = 0 THEN
    IF position('''company_score_config''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor company_score_config was not found'; END IF;
    def := replace(def, '''company_score_config''', '''company_score_config'', ''document_signoffs''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.document_signoffs TO pmis_reset_owner;
