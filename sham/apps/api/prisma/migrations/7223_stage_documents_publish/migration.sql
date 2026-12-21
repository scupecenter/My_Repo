-- Publish the owner-approved stage 4 to 10 document types (39) for new tasks only.
-- Mirrors admin_publish_document_type steps; a migration has no session actor, so it
-- uses the same direct publish helpers as earlier seed migrations. Guarded so a type
-- already published manually is skipped.
DO $$
DECLARE
  r record; codes text[] := ARRAY[
    'B13_PAC','B13_SNAGLIST','B13_SNAGCLOSE','B13_ASBUILT','C1_REQ','C2_PROOF','C3_REQ',
    'C4_TXTEST','D1_ACCESS','D2_SURVEY','D3_DN','D4_APPROVAL','D5_MOS','D7_COMM','D8_RSL',
    'D9_INTEG','D10A_MOP','D10B_WINDOW','D10_ONAIR','D11_SSV','D12_HWID','D13_EIR','D14_PAT',
    'D15_ASBUILT','D16_PAC','D16_SNAGLIST','F1_REPORT','F2_KPI','D17_LAUNCH','D17_RECON',
    'D17_HOTO','D17_OMCHK','B15_FAC','B15_SNAGCLOSE','D18_FAC','Z1_CLOSURE','E2_RECORD',
    'E3_CWRN','E3_TERN'];
  t record; task_codes text[];
BEGIN
  FOR r IN
    SELECT dt.id, dt.code, d.spec
    FROM public.document_types dt
    JOIN public.document_type_drafts d ON d.doc_type_id = dt.id
    WHERE dt.code = ANY (codes) AND dt.needs_review AND dt.published_version = 0
    ORDER BY dt.code
    FOR UPDATE OF dt
  LOOP
    PERFORM public.doc_validate_spec(r.spec);
    task_codes := ARRAY(SELECT DISTINCT p ->> 'ref'
                        FROM jsonb_array_elements(r.spec -> 'placements') p
                        WHERE p ->> 'target' = 'task');
    FOR t IN SELECT ti.id FROM public.task_instances ti
             JOIN public.task_definitions td ON td.id = ti.task_def_id
             WHERE td.code = ANY (task_codes) AND ti.state IN ('open','entry')
               AND NOT EXISTS (SELECT 1 FROM public.document_task_snapshots sn WHERE sn.task_id = ti.id)
    LOOP
      PERFORM public.doc_sync_task_slots_core(t.id);
    END LOOP;
    PERFORM public.doc_apply_spec(r.id, r.spec);
    UPDATE public.document_types
       SET lib_managed = true, needs_review = false,
           version = version + 1, updated_at = now()
     WHERE id = r.id;
    DELETE FROM public.document_type_drafts WHERE doc_type_id = r.id;
    PERFORM public.doc_snapshot_version(r.id, 'new_only', current_date,
      'stage documents approved for publishing', 0);
    PERFORM public.calc_audit('document_type_publish', 'document_type', r.id::text,
      NULL,
      r.spec || jsonb_build_object('code', r.code, 'published_version', 1,
                                   'apply_to', 'new_only', 'affected_open_tasks', 0),
      'stage documents approved for publishing');
  END LOOP;
END $$;
