-- 9577_integration_recon (contract 0.15.9577, ERP linkage PR-A part 9): reconciliation and rollback.
-- Mirror: db/sql/9577_integration_recon.sql (kept byte-identical).
--
--   1. integration_reconcile(link, register, rows): the worker hands the ERP snapshot over (one row per external
--      ref, with the field values the ERP holds). The key bridge is integration_record_refs. The answer lists the
--      refs only the ERP has (missing_here) and the refs only the system has (missing_there); a row whose values
--      differ queues one conflict per differing field with source reconciliation - the same resolution path as an
--      inbound conflict, the approval chain still the only writer.
--   2. Rollback is a compensating flow, never time travel: admin_integration_rollback cancels the PENDING work of a
--      run's batch (queued deliveries become blocked, queued runs of the batch are failed) and marks the run
--      rolled_back. Record changes a run already applied are never silently reversed; they are records with an
--      approval chain, and a reversal goes through a new version like any other change. Preview door included.
-- Additive, SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.integration_reconcile(p_link uuid, p_register text, p_rows jsonb, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row jsonb; ref text; rec_id uuid; cur_id uuid; cur_data jsonb; f text;
  missing_here jsonb := '[]'::jsonb; mismatches int := 0; checked int := 0;
BEGIN
  IF p_link IS NULL OR p_register IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN jsonb_build_object('error', 'bad_args');
  END IF;
  FOR row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    ref := row ->> 'ref';
    IF ref IS NULL THEN CONTINUE; END IF;
    checked := checked + 1;
    rec_id := public.integration_record_ref_find(p_link, p_register, ref);
    IF rec_id IS NULL THEN
      missing_here := missing_here || jsonb_build_array(ref);
      CONTINUE;
    END IF;
    SELECT c.id, c.data INTO cur_id, cur_data FROM public.register_records r
      JOIN public.register_records c ON c.entity_id = r.entity_id
      WHERE r.id = rec_id ORDER BY c.is_current DESC, c.version_no DESC LIMIT 1;
    IF cur_id IS NULL THEN CONTINUE; END IF;
    IF jsonb_typeof(row -> 'fields') = 'object' THEN
      FOR f IN SELECT jsonb_object_keys(row -> 'fields') LOOP
        IF cur_data -> f IS DISTINCT FROM row -> 'fields' -> f THEN
          mismatches := mismatches + 1;
          PERFORM public.integration_conflict_add(p_link, p_register, cur_id, f, row -> 'fields' -> f, cur_data -> f, 'reconciliation', p_request);
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'checked', checked,
    'missing_here', missing_here,
    'missing_there', coalesce((SELECT jsonb_agg(k.external_ref) FROM public.integration_record_refs k
      WHERE k.link_id = p_link AND k.register_key = p_register
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) e WHERE e ->> 'ref' = k.external_ref)), '[]'),
    'mismatches', mismatches);
END $$;

CREATE OR REPLACE FUNCTION public.integration_rollback_preview(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.integration_runs%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.integration_runs WHERE id = p_run;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('run', jsonb_build_object('id', r.id, 'link_id', r.link_id, 'kind', r.kind, 'status', r.status, 'batch_id', r.batch_id),
    'pending_deliveries', (SELECT count(*) FROM public.integration_deliveries v
      WHERE v.link_id = r.link_id AND v.status = 'queued'
        AND v.outbox_id IN (SELECT o.id FROM public.integration_outbox o WHERE o.batch_id = r.batch_id)),
    'queued_runs', (SELECT count(*) FROM public.integration_runs q WHERE q.batch_id = r.batch_id AND q.status = 'queued'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_rollback(p_run uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.integration_runs%ROWTYPE; blocked int := 0; cancelled int := 0;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.integration_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status IN ('rolled_back') THEN PERFORM public.wf_err('conflict'); END IF;
  WITH x AS (
    UPDATE public.integration_deliveries v SET status = 'blocked', last_error = 'rolled_back'
    WHERE v.link_id = r.link_id AND v.status = 'queued'
      AND v.outbox_id IN (SELECT o.id FROM public.integration_outbox o WHERE o.batch_id = r.batch_id)
    RETURNING 1)
  SELECT count(*) INTO blocked FROM x;
  WITH x AS (UPDATE public.integration_runs q SET status = 'failed', error = 'rolled_back', finished_at = now()
    WHERE q.batch_id = r.batch_id AND q.status = 'queued' RETURNING 1)
  SELECT count(*) INTO cancelled FROM x;
  UPDATE public.integration_runs SET status = 'rolled_back', finished_at = coalesce(finished_at, now()) WHERE id = r.id;
  PERFORM public.log_audit_write('integration_run_rolled_back', 'integration_run', r.id::text, to_jsonb(r),
    to_jsonb((SELECT q FROM public.integration_runs q WHERE q.id = r.id)), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'status', 'rolled_back', 'deliveries_blocked', blocked, 'runs_cancelled', cancelled);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_reconcile(uuid,text,jsonb,uuid)', 'integration_rollback_preview(uuid)', 'admin_integration_rollback(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_reconcile(uuid,text,jsonb,uuid)', 'integration_rollback_preview(uuid)', 'admin_integration_rollback(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
