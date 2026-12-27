-- 999504_erp_audit_completion (#3336 audit): one outbox, X12 channel, FORCE RLS, FK.
-- Mirror: db/sql/999504_erp_audit_completion.sql (identical).

-- X12 is its own EDI channel, never EDIFACT.
DO $$
BEGIN
  IF to_regclass('public.integration_edi_templates') IS NOT NULL THEN
    UPDATE public.integration_edi_templates SET format = 'x12' WHERE code = 'erp_x12';
  END IF;
END $$;

-- Local-record FK for mirrored entities (nullable: mirror-only rows stay valid).
DO $$
BEGIN
  IF to_regclass('public.erp_entity_records') IS NOT NULL
     AND to_regclass('public.register_records') IS NOT NULL THEN
    ALTER TABLE public.erp_entity_records
      ADD COLUMN IF NOT EXISTS local_record_id uuid;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_entity_records_local_record_fk') THEN
      ALTER TABLE public.erp_entity_records
        ADD CONSTRAINT erp_entity_records_local_record_fk
        FOREIGN KEY (local_record_id) REFERENCES public.register_records(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- One outbox: move ERP integration_outbox rows into automation_event_outbox.
DO $$
BEGIN
  IF to_regclass('public.integration_outbox') IS NOT NULL
     AND to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts, last_error, created_at, updated_at)
    SELECT left('erp:outbox:' || o.id::text, 240), 'erp', o.op,
      jsonb_build_object('register', o.register_key, 'record_id', o.record_id, 'payload', o.payload),
      public.automation_event_subject_key('erp', o.op,
        jsonb_build_object('register', o.register_key, 'record_id', o.record_id)),
      'pending', 0, NULL, o.created_at, o.created_at
    FROM public.integration_outbox o WHERE o.register_key LIKE 'erp:%'
    ON CONFLICT (dedupe_key) DO NOTHING;
    DELETE FROM public.integration_outbox WHERE register_key LIKE 'erp:%';
  END IF;
END $$;

/** ERP outbox enqueue writes ONLY automation_event_outbox (one outbox). */
CREATE OR REPLACE FUNCTION public.erp_outbox_enqueue(p_entity text, p_op text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_subject jsonb; v_id uuid;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job enqueues ERP outbox rows.'));
  END IF;
  IF p_entity NOT IN ('items','vendors','customers','purchase_requisitions','purchase_orders',
    'goods_receipts','invoices','payments','contracts','assets','warehouses','cost_centers')
     OR p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NULL THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'outbox_absent');
  END IF;
  v_subject := coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('entity', p_entity);
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES (left('erp:' || p_entity || ':' || p_op || ':' || md5(v_subject::text), 240),
    'erp', p_op, v_subject,
    public.automation_event_subject_key('erp', p_op, v_subject), 'pending', 0)
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('enqueued', true, 'id', v_id, 'outbox', 'automation_event_outbox');
END
$$;

ALTER FUNCTION public.erp_outbox_enqueue(text, text, jsonb) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.erp_outbox_enqueue(text, text, jsonb) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.erp_outbox_enqueue(text, text, jsonb) TO pmis_app;
  END IF;
END $$;

ALTER TABLE public.erp_entity_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_entity_records FORCE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
