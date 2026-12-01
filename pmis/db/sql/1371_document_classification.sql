-- 1371_document_classification (item 20 of the consolidated proposals of 2026-12-01; owner decisions relayed 2026-12-01: the mapping below, and that L2 approvers and Site
-- Engineers of a task keep downloading restricted files of their own tasks; no new table and no new grant).
-- Mirror: db/sql/1371_document_classification.sql (kept identical to prisma/migrations/1371_document_classification/migration.sql).
-- Spec: docs/spec/legal-hold.md (section Item 20).
--
--   1. document_types.classification: public | internal | restricted, default internal (today's behaviour: nothing changes until a type is set to restricted).
--      It travels in the type spec (doc_live_spec / doc_validate_spec / doc_apply_spec are patched in place, 0361 pattern), so it is drafted, versioned and
--      published with the type and set in Settings > Documents > Document types with a reason, through the existing save and publish doors.
--   2. A restricted file can be downloaded only by: the System Admin; the uploader; a holder of the document_types view grant in the region of the file; or a
--      holder of the task of the file (any level: Data Entry, a review level or the final approval, or whoever acted on it, so L2 approvers and Site Engineers keep access).
--      The check sits inside doc_audit (patched in place), which every file download already calls before the first byte, so no function is granted to the app role.
--   3. Every download of a file carries its level in the audit row (after.classification); restricted ones are the audit rows with classification = restricted.
--   4. Not granted, not new: no table, no permission, no EXECUTE to pmis_app. The helper below is owned by pmis_definer and called by doc_audit only.

ALTER TABLE document_types ADD COLUMN IF NOT EXISTS classification text NOT NULL DEFAULT 'internal';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_types_classification_chk') THEN
    ALTER TABLE document_types ADD CONSTRAINT document_types_classification_chk CHECK (classification IN ('public', 'internal', 'restricted'));
  END IF;
END $$;

-- The gate: returns the audit payload with the level added; raises wf:restricted_document (HTTP 403) when the caller may not open a restricted file.
CREATE OR REPLACE FUNCTION doc_restricted_gate(p_action text, p_entity text, p_id text, p_after jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); lvl text; up uuid; tid uuid; rid int; regs int[]; ok boolean;
BEGIN
  IF p_action <> 'document_file_download' OR p_entity <> 'document_file' OR actor IS NULL THEN RETURN p_after; END IF;
  SELECT dt.classification, f.uploaded_by, s.task_id, s.region_id INTO lvl, up, tid, rid
  FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id JOIN public.document_types dt ON dt.id = s.doc_type_id
  WHERE f.id = p_id::uuid;
  IF lvl IS NULL THEN RETURN p_after; END IF;
  IF lvl = 'restricted' THEN
    regs := public.wf_actor_regions('document_types', 'view');
    ok := public.app_user_is_system_admin(actor) OR up = actor OR regs IS NULL OR rid = ANY (regs)
      OR (tid IS NOT NULL AND (public.wf_is_eligible(tid, 'entry', actor) OR public.wf_is_eligible(tid, 'review', actor) OR public.wf_is_eligible(tid, 'approve', actor)
          OR EXISTS (SELECT 1 FROM public.task_level_actors a WHERE a.task_id = tid AND a.user_id = actor)));
    IF NOT ok THEN
      PERFORM public.wf_err('restricted_document', jsonb_build_object('detail', 'This document is restricted: only its uploader, the holders of its task and people with view access to document types can open it.'));
    END IF;
  END IF;
  RETURN coalesce(p_after, '{}'::jsonb) || jsonb_build_object('classification', lvl);
END $$;

DO $$
BEGIN
  ALTER FUNCTION doc_restricted_gate(text, text, text, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION doc_restricted_gate(text, text, text, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION doc_restricted_gate(text, text, text, jsonb) TO pmis_definer;
END $$;

-- The spec carries the level (patched in place; each anchor must exist).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.doc_live_spec(uuid)'::regprocedure);
  IF position('classification' IN def) = 0 THEN
    IF position('''is_active'', d.is_active);' IN def) = 0 THEN RAISE EXCEPTION 'doc_live_spec: the anchor was not found'; END IF;
    EXECUTE replace(def, '''is_active'', d.is_active);', '''is_active'', d.is_active, ''classification'', d.classification);');
  END IF;

  def := pg_get_functiondef('public.doc_apply_spec(uuid,jsonb)'::regprocedure);
  IF position('classification' IN def) = 0 THEN
    IF position('is_active = coalesce((p_spec ->> ''is_active'')::boolean, true), updated_at = now()' IN def) = 0 THEN RAISE EXCEPTION 'doc_apply_spec: the anchor was not found'; END IF;
    EXECUTE replace(def, 'is_active = coalesce((p_spec ->> ''is_active'')::boolean, true), updated_at = now()',
      'classification = coalesce(nullif(p_spec ->> ''classification'', ''''), classification), is_active = coalesce((p_spec ->> ''is_active'')::boolean, true), updated_at = now()');
  END IF;

  def := pg_get_functiondef('public.doc_validate_spec(jsonb)'::regprocedure);
  IF position('classification' IN def) = 0 THEN
    IF position('IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed''' IN def) = 0 THEN RAISE EXCEPTION 'doc_validate_spec: the anchor was not found'; END IF;
    EXECUTE replace(def, 'IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed''',
      'IF p_spec ? ''classification'' AND coalesce(p_spec ->> ''classification'', '''') NOT IN (''public'', ''internal'', ''restricted'') THEN
    errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/classification'', ''code'', ''invalid'', ''message'', ''classification is public, internal or restricted.''));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed''');
  END IF;

  def := pg_get_functiondef('public.doc_audit(text,text,text,uuid,integer,jsonb)'::regprocedure);
  IF position('doc_restricted_gate' IN def) = 0 THEN
    IF position('p_region, NULL, p_after, NULL, public.app_actor());' IN def) = 0 THEN RAISE EXCEPTION 'doc_audit: the anchor was not found'; END IF;
    EXECUTE replace(def, 'p_region, NULL, p_after, NULL, public.app_actor());', 'p_region, NULL, public.doc_restricted_gate(p_action, p_entity, p_id, p_after), NULL, public.app_actor());');
  END IF;
END $$;
