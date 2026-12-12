-- 9464_worker_doors_proof: the worker doors of web push, document text/OCR, the Master-import resume and the guest state need a signed context (door rule).
--
-- WHY. push_due, document_text_pending/put, document_ocr_pending/put, mi_apply_pending and guest_session_state were executable by the application role
-- with no check in the body: any session could read push endpoints and keys (push_due), the files waiting for text extraction, the running import
-- jobs (actor, session, step-up), a guest's expiry, or write extracted document text.
--
-- WHAT THIS CHANGES. One guard at the top of each body; nothing else. The live definitions are patched in place with pg_get_functiondef (push_due was
-- already patched in place by 0582, so a copy of the original would drop that). The LANGUAGE sql doors (push_due, document_text_pending,
-- document_ocr_pending, mi_apply_pending, guest_session_state) become plpgsql with the same single SELECT (RETURN QUERY / RETURN (SELECT ...),
-- '#variable_conflict use_column' on the TABLE ones). Owners, REVOKE and GRANT stay. Refusal is 42501.
--   push_due                    signed job 'web_push'            (PushService.sendDue; push_mark keeps its own gate in the Registers lane)
--   document_text_pending/put   signed job 'document_text'       (DocumentTextService.indexBatch)
--   document_ocr_pending/put    signed job 'document_text'       (DocumentTextService.ocrBatch)
--   mi_apply_pending            signed job 'import_batch_resume' (ImportJobsService.pending already opens it)
--   guest_session_state         the person themself (actor = p_user), a System Admin, or signed job 'user_state' (the session guard reads it before a person is signed in)
-- mi_apply_run needs no change: the 8-argument door already refuses without mi_can_use() (System Admin or a templates-administer delegate) and the 5/6/7-argument doors only delegate to it.
-- Mirror: db/sql/9464_worker_doors_proof.sql (kept identical to prisma/migrations/9464_worker_doors_proof/migration.sql).

DO $$
DECLARE
  spec text[][] := ARRAY[
    ARRAY['public.push_due(integer)',                'table',  'coalesce(public.app_ctx_get(''job_name''), '''') = ''web_push''',            'push_due: the signed web_push job context is required'],
    ARRAY['public.document_text_pending(integer)',   'table',  'coalesce(public.app_ctx_get(''job_name''), '''') = ''document_text''',       'document_text_pending: the signed document_text job context is required'],
    ARRAY['public.document_text_put(uuid,text,text)', 'plpgsql', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''document_text''',      'document_text_put: the signed document_text job context is required'],
    ARRAY['public.document_ocr_pending(integer)',    'table',  'coalesce(public.app_ctx_get(''job_name''), '''') = ''document_text''',       'document_ocr_pending: the signed document_text job context is required'],
    ARRAY['public.document_ocr_put(uuid,text,text)', 'plpgsql', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''document_text''',      'document_ocr_put: the signed document_text job context is required'],
    ARRAY['public.mi_apply_pending(integer)',        'table',  'coalesce(public.app_ctx_get(''job_name''), '''') = ''import_batch_resume''', 'mi_apply_pending: the signed import_batch_resume job context is required'],
    ARRAY['public.guest_session_state(uuid)',        'scalar', '(public.app_actor() IS NOT DISTINCT FROM p_user AND p_user IS NOT NULL) OR coalesce(public.app_actor_is_system_admin(), false) OR coalesce(public.app_ctx_get(''job_name''), '''') = ''user_state''', 'guest_session_state: the person, a System Admin or the signed user_state job context is required']
  ];
  i integer; def text; kind text; guard text; head text; body text; m text[]; nd text;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    def := pg_get_functiondef(spec[i][1]::regprocedure);
    IF def IS NULL THEN RAISE EXCEPTION '9464: % not found', spec[i][1]; END IF;
    IF position(spec[i][4] IN def) > 0 THEN CONTINUE; END IF; -- already guarded
    kind := spec[i][2];
    guard := format(E'  IF NOT (%s) THEN\n    RAISE EXCEPTION ''%s'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;', spec[i][3], spec[i][4]);
    IF kind = 'plpgsql' THEN
      IF def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9464: % is not plpgsql', spec[i][1]; END IF;
      nd := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n' || replace(guard, '\', '\\') || E'\n');
    ELSE
      IF def !~ 'LANGUAGE sql' THEN RAISE EXCEPTION '9464: % is not LANGUAGE sql', spec[i][1]; END IF;
      m := regexp_match(def, E'^(.*?\n)AS (\\$[a-z_]*\\$)(.*)\\2\\s*$', 's');
      IF m IS NULL THEN RAISE EXCEPTION '9464: cannot split %', spec[i][1]; END IF;
      head := replace(m[1], 'LANGUAGE sql', 'LANGUAGE plpgsql');
      body := regexp_replace(btrim(m[3], E' \n\t'), ';\s*$', '');
      nd := head || E'AS $function$\n' || CASE WHEN kind = 'table' THEN E'#variable_conflict use_column\n' ELSE '' END
            || E'BEGIN\n' || guard || E'\n  ' || CASE WHEN kind = 'table' THEN 'RETURN QUERY ' ELSE 'RETURN (' END || body
            || CASE WHEN kind = 'table' THEN E';\n' ELSE E');\n' END || E'END $function$';
    END IF;
    EXECUTE nd;
  END LOOP;
END $$;
