-- 202701021224_document_signoff (ENG-15, contract 0.15.1453). Electronic sign-off with a stamp on a COPY of a document. DRAFT: off by default.
-- Mirror: db/sql/202701021224_document_signoff.sql (kept byte-identical to prisma/migrations/202701021224_document_signoff/migration.sql).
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
--   4. The signed COPY (the original file is never touched) is kept as an object in storage; the row holds its key and hash. sham_app gets SELECT and INSERT on the table, nothing else.
-- New rights: SELECT and INSERT on document_signoffs for the application role, and EXECUTE on the two settings functions.
-- Trust core (12312, which sorts before this file) is late-bound at the end of this file: sign-off trust columns, gate/guard/audit/expire/verify doors.
SELECT set_config('app.region_ids', '*', true);

ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'sign_documents';

INSERT INTO settings (key, value, description, updated_at)
VALUES ('docs.signoff', '{"version": 0, "enabled": false, "steps": 2, "corner": "bottom_right", "page": "last"}'::jsonb,
        'Electronic sign-off with a stamp on a copy of a document: the switch (off by default) and the stamp choices (see migration 1453).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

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
GRANT SELECT, INSERT ON document_signoffs TO sham_app;
GRANT SELECT ON document_signoffs TO sham_definer;
GRANT SELECT ON public.document_files, public.document_slots, public.library_generated_docs, public.register_definitions, public.users TO sham_definer;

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

-- ---------------------------------------------------------------------------------------------------------------------
-- Trust core late binding (12312 sorts BEFORE this file lexicographically, so the
-- trust tables/policy/evidence already exist; everything that touches
-- document_signoffs is bound here, after the table).
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE document_signoffs ADD COLUMN assurance integer NOT NULL DEFAULT 1 CHECK (assurance BETWEEN 0 AND 3);
ALTER TABLE document_signoffs ADD COLUMN policy_id uuid REFERENCES trust_assurance_policies (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN policy_source jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE document_signoffs ADD COLUMN frozen_sha256 text;
ALTER TABLE document_signoffs ADD COLUMN expires_at timestamptz(6);
ALTER TABLE document_signoffs ADD COLUMN target_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN replacement_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN scope jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE trust_evidence_log ADD CONSTRAINT trust_evidence_signoff_fk
  FOREIGN KEY (signoff_id) REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE trust_subject_links ADD CONSTRAINT trust_subject_signoff_fk
  FOREIGN KEY (signoff_id) REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs DROP CONSTRAINT document_signoffs_event_check;
ALTER TABLE document_signoffs ADD CONSTRAINT document_signoffs_event_check
  CHECK (event IN ('sign', 'revoke', 'void', 'supersede', 'expire'));
ALTER TABLE document_signoffs DROP CONSTRAINT document_signoffs_shape;
ALTER TABLE document_signoffs ADD CONSTRAINT document_signoffs_shape CHECK (
  (event = 'sign' AND revokes_id IS NULL AND target_id IS NULL AND copy_key IS NOT NULL
     AND copy_sha256 IS NOT NULL AND copy_kind IS NOT NULL AND copy_size IS NOT NULL)
  OR (event IN ('revoke', 'void', 'expire') AND coalesce(target_id, revokes_id) IS NOT NULL
     AND copy_key IS NULL AND char_length(btrim(coalesce(reason, ''))) >= 3)
  OR (event = 'supersede' AND target_id IS NOT NULL AND replacement_id IS NOT NULL
     AND copy_key IS NULL AND char_length(btrim(coalesce(reason, ''))) >= 3));
CREATE UNIQUE INDEX document_signoffs_one_terminal_idx
  ON document_signoffs (target_id) WHERE event IN ('revoke', 'void', 'expire', 'supersede') AND target_id IS NOT NULL;

-- The policy scope of a document, derived server-side from the document itself:
-- project is the project of the document's site (sites.project_id -> projects.code),
-- never the site; document type is the slot/template type; entity is not invented
-- from the region and role comes from the actor's assignments in trust_gate.
-- A caller-supplied scope is never accepted for a document.
CREATE OR REPLACE FUNCTION trust_scope_for_doc(p_kind text, p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE site uuid; doc_type text; project text;
BEGIN
  -- grant-gate: internal scope derivation for the trust doors; the caller door checks the signed actor.
  IF p_kind = 'file' THEN
    SELECT s.site_id, dt.code INTO site, doc_type
    FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id
    LEFT JOIN public.document_types dt ON dt.id = s.doc_type_id
    WHERE f.id = p_ref;
  ELSIF p_kind = 'generated' THEN
    SELECT g.site_id, dt.code INTO site, doc_type
    FROM public.library_generated_docs g
    LEFT JOIN public.document_types dt ON dt.id = g.doc_type_id
    WHERE g.id = p_ref;
  END IF;
  IF site IS NULL THEN RETURN NULL; END IF;
  -- sites.project_id and projects are owned by later-sorting migrations (2640);
  -- read them dynamically so this definition also applies before they exist.
  IF to_regclass('public.projects') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
    EXECUTE 'SELECT p.code FROM public.sites s LEFT JOIN public.projects p ON p.id = s.project_id WHERE s.id = $1'
      INTO project USING site;
  END IF;
  RETURN jsonb_build_object('entity_key', NULL, 'project_key', project,
                            'doc_type_code', doc_type, 'role_code', NULL, 'site_id', site);
END $$;

-- Current state of one sign row, derived from terminal rows and expiry only.
CREATE OR REPLACE FUNCTION trust_signoff_state(p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; t text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.document_signoffs x WHERE x.id = p_id AND x.event = 'sign';
  IF s.id IS NULL THEN RETURN 'none'; END IF;
  IF public.app_ctx_get('job_name') IS NULL AND NOT public.app_actor_is_system_admin()
     AND NOT public.signoff_doc_visible(s.doc_kind, s.doc_ref) THEN RETURN 'none'; END IF;
  SELECT x.event INTO t FROM public.document_signoffs x
   WHERE x.target_id = s.id AND x.event IN ('revoke', 'void', 'expire', 'supersede') LIMIT 1;
  RETURN CASE
    WHEN t = 'revoke' THEN 'revoked'
    WHEN t = 'void' THEN 'void'
    WHEN t = 'supersede' THEN 'superseded'
    WHEN t = 'expire' OR (s.expires_at IS NOT NULL AND s.expires_at <= now()) THEN 'expired'
    ELSE 'active' END;
END $$;

-- The gate. Mirrors evaluateGate() in trust.ts; mandatory fails closed, an
-- exception/override never flips revoked/void/superseded/expired/tampered, a
-- pending exception counts for nothing, and the scope is derived from the
-- document (p_scope is kept for signature compatibility and ignored).
CREATE OR REPLACE FUNCTION trust_gate(p_doc_kind text, p_doc_ref uuid, p_scope jsonb DEFAULT '{}'::jsonb,
                                      p_condition_met boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pol jsonb; d record; s record; state text; cur_hash text; exc record; marked boolean; scope jsonb; roles text[];
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS NULL AND NOT public.app_actor_is_system_admin()
     AND NOT public.signoff_doc_visible(p_doc_kind, p_doc_ref) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  scope := public.trust_scope_for_doc(p_doc_kind, p_doc_ref);
  IF scope IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(array_agg(DISTINCT ro.code), '{}') INTO roles
  FROM public.user_role_assignments a JOIN public.roles ro ON ro.id = a.role_id
  WHERE a.user_id = public.app_actor() AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now());
  scope := scope || jsonb_build_object('role_codes', to_jsonb(roles));
  pol := public.trust_resolve_policy(scope);
  SELECT * INTO d FROM public.signoff_doc(p_doc_kind, p_doc_ref);
  cur_hash := d.sha256;
  SELECT * INTO s FROM public.document_signoffs x
   WHERE x.doc_kind = p_doc_kind AND x.doc_ref = p_doc_ref AND x.event = 'sign'
   ORDER BY x.level DESC, x.created_at DESC LIMIT 1;
  state := CASE WHEN s.id IS NULL THEN 'none' ELSE public.trust_signoff_state(s.id) END;
  IF state = 'active' AND cur_hash IS NOT NULL AND coalesce(s.frozen_sha256, s.source_sha256) <> cur_hash THEN
    state := 'tampered';
  END IF;
  -- Assurance-0 mark, bound to the exact bytes it declared: a changed file
  -- (different current hash) inherits no mark.
  marked := cur_hash IS NOT NULL AND EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'document_file_marked'
                    AND a.entity_id = p_doc_ref::text
                    AND coalesce((a.after ->> 'signed')::boolean, false)
                    AND a.after ->> 'file_sha256' = cur_hash);
  IF NOT coalesce((pol ->> 'enabled')::boolean, true) OR pol ->> 'requirement' = 'optional'
     OR (pol ->> 'requirement' = 'conditional' AND NOT coalesce(p_condition_met, true)) THEN
    RETURN jsonb_build_object('satisfied', true, 'reason', 'not_required', 'via', 'not_required',
      'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'marked_only', marked AND s.id IS NULL);
  END IF;
  IF NOT public.trust_enabled() THEN
    RETURN jsonb_build_object('satisfied', false, 'reason', 'trust_not_activated', 'via', NULL,
      'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'visible_exception', false);
  END IF;
  IF state IN ('revoked', 'void', 'superseded', 'expired', 'tampered') THEN
    RETURN jsonb_build_object('satisfied', false, 'reason', 'evidence_' || state, 'via', NULL,
      'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'visible_exception', false);
  END IF;
  IF s.id IS NULL AND marked THEN
    RETURN jsonb_build_object('satisfied', false, 'reason', 'assurance_0_declaration_only', 'via', NULL,
      'state', 'marked_only', 'achieved_assurance', 0, 'policy', pol, 'scope', scope, 'visible_exception', false);
  END IF;
  IF state = 'active' AND coalesce(s.assurance, 1) >= coalesce((pol ->> 'assurance')::int, 1) THEN
    RETURN jsonb_build_object('satisfied', true, 'reason', 'evidence_active', 'via', 'evidence',
      'state', state, 'achieved_assurance', s.assurance, 'policy', pol, 'scope', scope, 'signoff_id', s.id,
      'frozen_sha256', coalesce(s.frozen_sha256, s.source_sha256), 'current_sha256', cur_hash);
  END IF;
  -- Provider evidence bridge (#3901): a completed e-sign envelope lands its
  -- signed copy and writes a 'signed' evidence row at assurance 2/3 bound to
  -- the landed file hash. That row satisfies the gate for that exact document
  -- and hash, unless a later terminal evidence row ends it. Only definer
  -- doors write evidence, so this cannot be forged by the app role.
  IF cur_hash IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.trust_evidence_log e
    WHERE e.event_type = 'signed' AND e.doc_kind = p_doc_kind AND e.doc_ref = p_doc_ref
      AND e.signoff_id IS NULL
      AND coalesce((e.payload ->> 'assurance')::int, 0) >= coalesce((pol ->> 'assurance')::int, 1)
      AND coalesce((e.payload ->> 'assurance')::int, 0) >= 2
      AND e.source_sha256 = cur_hash
      AND NOT EXISTS (SELECT 1 FROM public.trust_evidence_log t
                      WHERE t.seq > e.seq AND t.event_type IN ('revoked', 'voided', 'superseded', 'expired')
                        AND t.payload ->> 'envelope_id' = e.payload ->> 'envelope_id')
  ) THEN
    RETURN jsonb_build_object('satisfied', true, 'reason', 'provider_evidence_active', 'via', 'evidence',
      'state', 'active', 'policy', pol, 'scope', scope, 'signoff_id', s.id,
      'frozen_sha256', cur_hash, 'current_sha256', cur_hash);
  END IF;
  SELECT * INTO exc FROM public.trust_exceptions e
   WHERE e.status = 'active'
     AND ((e.doc_kind = p_doc_kind AND e.doc_ref = p_doc_ref)
       OR (e.doc_ref IS NULL
         AND EXISTS (SELECT 1 FROM (VALUES ('entity_key'), ('project_key'), ('doc_type_code'), ('role_code')) v(k)
                     WHERE nullif(e.scope ->> k, '') IS NOT NULL)
         AND (nullif(e.scope ->> 'entity_key', '') IS NULL OR e.scope ->> 'entity_key' = scope ->> 'entity_key')
         AND (nullif(e.scope ->> 'project_key', '') IS NULL OR e.scope ->> 'project_key' = scope ->> 'project_key')
         AND (nullif(e.scope ->> 'doc_type_code', '') IS NULL OR e.scope ->> 'doc_type_code' = scope ->> 'doc_type_code')
         AND (nullif(e.scope ->> 'role_code', '') IS NULL OR e.scope ->> 'role_code' = ANY (roles))))
   ORDER BY (e.expires_at > now()) DESC, e.created_at DESC LIMIT 1;
  IF exc.id IS NOT NULL THEN
    IF exc.expires_at <= now() THEN
      RETURN jsonb_build_object('satisfied', false, 'reason', exc.kind || '_expired', 'via', NULL,
        'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'visible_exception', true);
    END IF;
    IF (exc.kind = 'exception' AND coalesce((pol ->> 'allow_exception')::boolean, false))
       OR (exc.kind = 'override' AND coalesce((pol ->> 'allow_override')::boolean, false)) THEN
      RETURN jsonb_build_object('satisfied', true, 'reason', exc.kind || '_visible', 'via', exc.kind,
        'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'exception_id', exc.id, 'visible_exception', true);
    END IF;
  END IF;
  RETURN jsonb_build_object('satisfied', false,
    'reason', CASE WHEN s.id IS NULL THEN 'evidence_missing' ELSE 'assurance_insufficient' END,
    'via', NULL, 'state', state, 'policy', pol, 'scope', scope, 'signoff_id', s.id, 'visible_exception', false);
END $$;

-- Guard: 1453 rules plus policy, frozen hash and the new terminal events.
CREATE OR REPLACE FUNCTION document_signoffs_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d record; st jsonb; steps int; tl int;
        tgt public.document_signoffs; l1 public.document_signoffs; l2 public.document_signoffs;
        u record; pol jsonb; gate jsonb; scope jsonb; job_expire boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'document_signoffs is insert-only' USING ERRCODE = 'insufficient_privilege'; END IF;
  job_expire := NEW.event = 'expire' AND public.app_ctx_get('job_name') IS NOT NULL;
  IF a IS NULL AND NOT job_expire THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.doc_ref::text));
  st := public.signoff_settings_json();
  IF NOT coalesce((st ->> 'enabled')::boolean, false) AND NOT job_expire THEN PERFORM public.wf_err('feature_off'); END IF;
  IF NOT public.app_ctx_stepup() AND NOT job_expire THEN PERFORM public.wf_err('step_up_required'); END IF;
  NEW.created_at := now();
  IF NEW.event = 'sign' THEN
    SELECT x.display_name, x.employee_id INTO u FROM public.users x WHERE x.id = a;
    NEW.signer_id := a; NEW.signer_name := coalesce(u.display_name, ''); NEW.signer_employee_id := u.employee_id;
    SELECT * INTO d FROM public.signoff_doc(NEW.doc_kind, NEW.doc_ref);
    IF d.site_id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document does not exist or cannot be signed.')); END IF;
    IF d.mime LIKE 'image/%' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/doc_ref', 'not_supported', 'A photo is not signed.'))); END IF;
    IF NOT public.signoff_actor_may(NEW.doc_kind, NEW.doc_ref, d.region_id) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the sign-off right for this region.')); END IF;
    IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/expires_at', 'invalid', 'Expiry must be in the future.')));
    END IF;
    NEW.site_id := d.site_id; NEW.region_id := d.region_id; NEW.source_sha256 := d.sha256;
    NEW.frozen_sha256 := d.sha256;  -- frozen at signing; a replaced file is a new doc_ref and inherits nothing
    NEW.assurance := 1;             -- internal stamp + step-up; assurance 2/3 arrive only through their provider carriers
    scope := public.trust_scope_for_doc(NEW.doc_kind, NEW.doc_ref);  -- derived, never caller-supplied
    NEW.scope := scope;
    pol := public.trust_resolve_policy(scope);
    NEW.policy_id := (pol ->> 'id')::uuid; NEW.policy_source := pol;
    IF pol ->> 'requirement' IN ('mandatory', 'conditional') THEN
      IF NOT public.trust_enabled() THEN
        PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'A mandatory trust policy applies and trust is not activated in Settings.'));
      END IF;
      IF coalesce((pol ->> 'assurance')::int, 1) > 1 THEN
        gate := public.trust_gate(NEW.doc_kind, NEW.doc_ref, scope, true);
        IF NOT coalesce((gate ->> 'satisfied')::boolean, false) THEN
          PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
            'Policy requires assurance ' || (pol ->> 'assurance') || ' from ' || (pol ->> 'source') ||
            '; internal signing is assurance 1 and no valid exception applies.'));
        END IF;
      END IF;
    END IF;
    IF NEW.replacement_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.document_signoffs r WHERE r.id = NEW.replacement_id AND r.event = 'sign'
        AND r.doc_kind = NEW.doc_kind AND r.doc_ref = NEW.doc_ref AND r.level = NEW.level
        AND public.trust_signoff_state(r.id) = 'active') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A replacement sign-off names the active sign-off of the same document and level that it replaces.'));
    END IF;
    steps := coalesce((st ->> 'steps')::int, 2);
    IF d.task_id IS NOT NULL THEN tl := public.wf_task_levels(d.task_id); IF tl IS NOT NULL THEN steps := least(steps, greatest(tl, 1)); END IF; END IF;
  ELSE
    NEW.target_id := coalesce(NEW.target_id, NEW.revokes_id);
    IF NEW.event = 'revoke' THEN NEW.revokes_id := NEW.target_id; END IF;
    SELECT * INTO tgt FROM public.document_signoffs s WHERE s.id = NEW.target_id;
    IF tgt.id IS NULL OR tgt.event <> 'sign' OR tgt.doc_kind <> NEW.doc_kind OR tgt.doc_ref <> NEW.doc_ref THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sign-off does not exist.'));
    END IF;
    IF public.trust_signoff_state(tgt.id) <> 'active' AND NEW.event <> 'expire' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The sign-off is already terminal.'));
    END IF;
    IF NEW.event = 'expire' THEN
      -- Expiry is a fact, not a decision: only a due sign-off expires (void is
      -- the decision). A second expiry row is refused by the terminal index.
      IF tgt.expires_at IS NULL OR tgt.expires_at > now() THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The sign-off is not due to expire; void it instead.'));
      END IF;
      IF EXISTS (SELECT 1 FROM public.document_signoffs x WHERE x.target_id = tgt.id) THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The sign-off is already terminal.'));
      END IF;
    END IF;
    IF NEW.event = 'supersede' THEN
      IF NEW.replacement_id IS NULL OR NEW.replacement_id = tgt.id OR NOT EXISTS (
        SELECT 1 FROM public.document_signoffs r WHERE r.id = NEW.replacement_id AND r.event = 'sign'
          AND r.doc_kind = NEW.doc_kind AND r.doc_ref = NEW.doc_ref AND r.level = tgt.level
          AND r.created_at > tgt.created_at AND public.trust_signoff_state(r.id) = 'active') THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Supersede needs a newer active replacement sign-off of the same document and level.'));
      END IF;
    END IF;
    IF job_expire THEN
      NEW.signer_id := tgt.signer_id; NEW.signer_name := 'system (expiry job)'; NEW.signer_employee_id := NULL;
    ELSE
      IF tgt.signer_id <> a AND NOT public.app_actor_is_system_admin() THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the signer or a System Admin ends a sign-off.'));
      END IF;
      SELECT x.display_name, x.employee_id INTO u FROM public.users x WHERE x.id = a;
      NEW.signer_id := a; NEW.signer_name := coalesce(u.display_name, ''); NEW.signer_employee_id := u.employee_id;
    END IF;
    NEW.site_id := tgt.site_id; NEW.region_id := tgt.region_id;
    NEW.source_sha256 := tgt.source_sha256; NEW.frozen_sha256 := coalesce(tgt.frozen_sha256, tgt.source_sha256);
    NEW.assurance := tgt.assurance; NEW.policy_id := tgt.policy_id; NEW.policy_source := tgt.policy_source;
    NEW.scope := tgt.scope; NEW.level := tgt.level;
  END IF;
  SELECT * INTO l1 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 1
    AND public.trust_signoff_state(s.id) = 'active' ORDER BY s.created_at DESC LIMIT 1;
  SELECT * INTO l2 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 2
    AND public.trust_signoff_state(s.id) = 'active' ORDER BY s.created_at DESC LIMIT 1;
  IF NEW.event = 'sign' THEN
    IF NEW.level > steps THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This document needs fewer sign-offs.')); END IF;
    IF NEW.level = 1 AND l1.id IS NOT NULL AND l1.id IS DISTINCT FROM NEW.replacement_id THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 is already signed.')); END IF;
    IF NEW.level = 2 THEN
      IF l1.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 signs first.')); END IF;
      IF l2.id IS NOT NULL AND l2.id IS DISTINCT FROM NEW.replacement_id THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is already signed.')); END IF;
      IF l1.signer_id = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is signed by another person.')); END IF;
    END IF;
    IF NEW.copy_key !~ '^signoff/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/copy_key', 'invalid', 'Not a copy key.'))); END IF;
  ELSE
    IF tgt.level = 1 AND l2.id IS NOT NULL AND NEW.event IN ('revoke', 'void') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'End level 2 first.'));
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a_document_signoffs_guard BEFORE INSERT OR UPDATE OR DELETE ON document_signoffs FOR EACH ROW EXECUTE FUNCTION document_signoffs_guard();

-- Evidence + audit + re-request + steering suspension, in the same transaction.
CREATE OR REPLACE FUNCTION document_signoffs_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text; subj record;
BEGIN
  -- grant-gate: trigger-only audit writer; the guarded document_signoffs insert is the caller check.
  ev := CASE NEW.event WHEN 'sign' THEN 'signed' WHEN 'revoke' THEN 'revoked'
                       WHEN 'void' THEN 'voided' WHEN 'supersede' THEN 'superseded' ELSE 'expired' END;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id,
                                         source_sha256, copy_sha256, payload)
  VALUES (ev, NEW.doc_kind, NEW.doc_ref, NEW.id, NEW.signer_id, NEW.region_id,
          coalesce(NEW.frozen_sha256, NEW.source_sha256), NEW.copy_sha256,
          jsonb_build_object('level', NEW.level, 'assurance', NEW.assurance, 'target_id', NEW.target_id,
            'replacement_id', NEW.replacement_id, 'reason', NEW.reason, 'policy_source', NEW.policy_source,
            'scope', NEW.scope, 'expires_at', NEW.expires_at,
            'actor_kind', CASE WHEN public.app_actor() IS NULL THEN 'job' ELSE 'user' END));
  PERFORM public.log_audit_write('document_signoff_' || NEW.event, 'document', NEW.doc_ref::text, NULL,
    jsonb_build_object('signoff_id', NEW.id, 'kind', NEW.doc_kind, 'level', NEW.level, 'assurance', NEW.assurance,
      'copy_kind', NEW.copy_kind, 'source_sha256', NEW.source_sha256, 'copy_sha256', NEW.copy_sha256,
      'target_id', NEW.target_id, 'replacement_id', NEW.replacement_id),
    NEW.reason, NEW.site_id, NEW.region_id);
  IF NEW.event IN ('revoke', 'void', 'expire', 'supersede') THEN
    INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id, source_sha256, payload)
    VALUES ('re_requested', NEW.doc_kind, NEW.doc_ref, NEW.target_id, NEW.signer_id, NEW.region_id,
            coalesce(NEW.frozen_sha256, NEW.source_sha256),
            jsonb_build_object('because', ev, 'level', NEW.level, 'replacement_id', NEW.replacement_id));
    FOR subj IN SELECT * FROM public.trust_subject_links l WHERE l.signoff_id = NEW.target_id LOOP
      INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, subject_kind, subject_ref,
                                             actor_id, region_id, source_sha256, payload)
      VALUES ('subject_suspended', NEW.doc_kind, NEW.doc_ref, NEW.target_id, subj.subject_kind, subj.subject_ref,
              NEW.signer_id, NEW.region_id, coalesce(NEW.frozen_sha256, NEW.source_sha256),
              jsonb_build_object('because', ev, 'action', 're_present'));
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER z_document_signoffs_audit AFTER INSERT ON document_signoffs FOR EACH ROW EXECUTE FUNCTION document_signoffs_audit();

-- Expire due sign-offs (admin/job door; each expiry is a terminal row). The
-- insert runs as the definer under the expire-only policy below; the guard
-- accepts the signed job context in place of a person.
CREATE OR REPLACE FUNCTION trust_expire_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0;
BEGIN
  IF NOT public.app_actor_is_system_admin() AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'expire due: System Admin or job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN SELECT * FROM public.document_signoffs s WHERE s.event = 'sign'
           AND s.expires_at IS NOT NULL AND s.expires_at <= now()
           AND NOT EXISTS (SELECT 1 FROM public.document_signoffs t WHERE t.target_id = s.id) LOOP
    INSERT INTO public.document_signoffs (event, doc_kind, doc_ref, level, target_id, reason)
    VALUES ('expire', r.doc_kind, r.doc_ref, r.level, r.id, 'sign-off expiry reached');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('expired', n);
END $$;

-- Slot approval gate: a mandatory policy blocks approval until the gate passes.
-- The scope is derived inside trust_gate from the document, never from the slot.
CREATE OR REPLACE FUNCTION trust_slot_approval_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; gate jsonb;
BEGIN
  -- grant-gate: trigger-only gate; the slot update that fires it is the caller check.
  IF NEW.status::text = 'approved' AND OLD.status::text <> 'approved' THEN
    SELECT df.id INTO f FROM public.document_files df
     WHERE df.slot_id = NEW.id AND df.is_current AND df.withdrawn_at IS NULL
     ORDER BY df.version DESC LIMIT 1;
    IF f.id IS NOT NULL THEN
      gate := public.trust_gate('file', f.id, '{}'::jsonb, true);
      IF (gate -> 'policy' ->> 'requirement') = 'mandatory'
         AND NOT coalesce((gate ->> 'satisfied')::boolean, false) THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
          'Trust gate: ' || (gate ->> 'reason') || ' (policy source ' || (gate -> 'policy' ->> 'source') || ').'));
      END IF;
      IF gate ->> 'via' IN ('exception', 'override') THEN
        INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, region_id, payload)
        VALUES (CASE WHEN gate ->> 'via' = 'exception' THEN 'exception_granted' ELSE 'override_used' END,
                'file', f.id, public.app_actor(), NEW.region_id,
                jsonb_build_object('slot_id', NEW.id, 'gate', gate, 'visible', true));
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_trust_slot_approval_guard ON document_slots;
CREATE TRIGGER z_trust_slot_approval_guard BEFORE UPDATE OF status ON document_slots
  FOR EACH ROW EXECUTE FUNCTION trust_slot_approval_guard();

-- ---------------------------------------------------------------- item 9: honest assurance 0
CREATE OR REPLACE FUNCTION doc_mark_file(p_file uuid, p_signed boolean, p_stamped boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); f public.document_files%ROWTYPE; s public.document_slots%ROWTYPE; res jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'document marks: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.document_files WHERE id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id;
  IF NOT public.app_region_read(s.is_global, s.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF f.uploaded_by <> actor THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'Only the person who uploaded a version marks it as the signed or stamped copy.'));
  END IF;
  -- Assurance 0: the uploader's declaration only. No hash of a signer, no
  -- identity proof, no gate: it never satisfies a mandatory policy, and the
  -- mark is bound to this file id and its exact hash, so a replaced file
  -- inherits nothing.
  res := jsonb_build_object('signed', coalesce(p_signed, false), 'stamped', coalesce(p_stamped, false),
    'assurance', 0, 'declaration_only', true, 'gate_satisfied', false, 'file_sha256', f.sha256);
  PERFORM public.log_audit_write('document_file_marked', 'document_file', p_file::text, NULL, res,
    'Assurance-0 declaration: signed / stamped copy marker (not a signature)', NULL, s.region_id);
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, region_id, source_sha256, payload)
  VALUES ('marked_only', 'file', p_file, actor, s.region_id, f.sha256, res);
  RETURN res;
END $$;

-- Independent verification outcome, recorded only on an explicit POST (never on
-- a GET): a failure becomes evidence + a mandatory central notification, once
-- per sign-off and presented hash per day, so repeats cannot flood the chain.
CREATE OR REPLACE FUNCTION trust_record_verification(p_signoff uuid, p_ok boolean, p_actual_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; recorded boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT * INTO s FROM public.document_signoffs WHERE id = p_signoff AND event = 'sign';
  IF s.id IS NULL OR NOT public.signoff_doc_visible(s.doc_kind, s.doc_ref) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce(p_ok, false) AND public.trust_enabled() THEN
    IF NOT EXISTS (SELECT 1 FROM public.trust_evidence_log e
                   WHERE e.event_type = 'verification_failed' AND e.signoff_id = s.id
                     AND e.payload ->> 'actual_copy_sha256' IS NOT DISTINCT FROM p_actual_sha256
                     AND e.created_at > now() - interval '1 day') THEN
      INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id, source_sha256, copy_sha256, payload)
      VALUES ('verification_failed', s.doc_kind, s.doc_ref, s.id, public.app_actor(), s.region_id,
              coalesce(s.frozen_sha256, s.source_sha256), p_actual_sha256,
              jsonb_build_object('expected_copy_sha256', s.copy_sha256, 'actual_copy_sha256', p_actual_sha256));
      recorded := true;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', coalesce(p_ok, false), 'recorded', recorded,
    'state', public.trust_signoff_state(s.id),
    'frozen_sha256', coalesce(s.frozen_sha256, s.source_sha256), 'expected_copy_sha256', s.copy_sha256);
END $$;

ALTER TABLE document_signoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_signoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON document_signoffs FOR SELECT USING (app_region_check(region_id) AND signoff_doc_visible(doc_kind, doc_ref));
CREATE POLICY rls_insert ON document_signoffs FOR INSERT WITH CHECK (signer_id = app_actor() AND app_region_check(region_id) AND (event <> 'sign' OR signoff_actor_may(doc_kind, doc_ref, region_id)));
-- The expiry door inserts as the definer, expire rows only, under a signed job
-- or a System Admin actor; the guard re-checks that the sign-off is due.
GRANT SELECT, INSERT ON document_signoffs TO sham_definer;
CREATE POLICY trust_definer_expire ON document_signoffs FOR INSERT TO sham_definer
  WITH CHECK (event = 'expire' AND (public.app_ctx_get('job_name') IS NOT NULL OR public.app_actor_is_system_admin()));
CREATE POLICY trust_definer_read ON document_signoffs FOR SELECT TO sham_definer USING (true);
-- Evidence and subject links: document-visible readers (12312 left them
-- admin/creator-only because signoff_doc_visible did not exist yet).
DROP POLICY IF EXISTS trust_app_read ON trust_evidence_log;
CREATE POLICY trust_app_read ON trust_evidence_log FOR SELECT TO sham_app
  USING (public.app_actor_is_system_admin()
         OR (doc_kind IS NOT NULL AND doc_ref IS NOT NULL AND public.signoff_doc_visible(doc_kind, doc_ref)
             AND (region_id IS NULL OR public.app_region_check(region_id))));
DROP POLICY IF EXISTS trust_app_read ON trust_subject_links;
CREATE POLICY trust_app_read ON trust_subject_links FOR SELECT TO sham_app
  USING (public.app_actor_is_system_admin() OR created_by = public.app_actor()
         OR public.signoff_doc_visible(doc_kind, doc_ref));

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['signoff_settings_json()', 'admin_save_signoff_settings(jsonb, text, integer)', 'signoff_doc(text, uuid)', 'signoff_actor_may(text, uuid, integer)', 'signoff_doc_visible(text, uuid)', 'document_signoffs_guard()', 'document_signoffs_audit()',
    'trust_scope_for_doc(text, uuid)', 'trust_signoff_state(uuid)', 'trust_gate(text, uuid, jsonb, boolean)',
    'trust_expire_due()', 'trust_slot_approval_guard()', 'doc_mark_file(uuid, boolean, boolean)',
    'trust_record_verification(uuid, boolean, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION signoff_settings_json(), admin_save_signoff_settings(jsonb, text, integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION signoff_actor_may(text, uuid, integer), signoff_doc_visible(text, uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION trust_signoff_state(uuid), trust_gate(text, uuid, jsonb, boolean),
      trust_expire_due(), trust_record_verification(uuid, boolean, text) TO sham_app;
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

-- Settings registry (9640): docs.signoff declared once with its seed default, owner door, screen and consumers,
-- so the registry completeness check stays empty and an admin edits it in one place.
SELECT set_config('app.region_ids', '*', true);
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('docs.signoff', 'documents', 'object', '{"version": 0, "enabled": false, "steps": 2, "corner": "bottom_right", "page": "last"}'::jsonb, 'admin_save_signoff_settings', '/settings/documents/signoff', 'Document sign-off (migration 1453): enabled, steps, stamp corner and page. Off by default; nobody can sign while disabled.',
   'document signoff (1453): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","steps","corner","page"]}'::jsonb, '{"control":"json","section":"documents/signoff","label_en":"Document sign-off","label_ar":"توقيع المستندات","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/documents/signoff","en":"Document sign-off settings screen","ar":"شاشة إعدادات توقيع المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
