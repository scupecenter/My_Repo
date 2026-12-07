-- 1098 (FR-8 of the framework decisions, FR-9 row): the import pipeline closes its loop — parse, validate, preview, apply (the batch id), and now revert.
-- One door `imp_undo_batch(batch, version, reason)`: the batch must be applied; the holder is the uploader or a System Admin (the rule of the discard);
-- every row goes back through the EXISTING per-record doors with the caller's own rights, so nothing here is a new right:
--   - a created record still in the open flow is voided through reg_void_record (the register's delete grant decides);
--   - an updated record is re-saved with the old cell values of the row's diff through reg_save_record (a new version in the normal flow);
--   - a created record already approved, or a row a door refuses, is listed in `held` with the reason, and the batch still closes as undone.
-- A batch of another kind (New sites, stream, Master) is refused: only a register batch is reverted today (the does-not-apply list of the PR).
-- Additive. Nothing is deleted (the void hides; the recycle bin rules apply).

CREATE OR REPLACE FUNCTION public.imp_undo_batch(p_batch uuid, p_version integer, p_reason text, p_stepup boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  b public.import_batches%ROWTYPE;
  r record; rec public.register_records%ROWTYPE;
  old jsonb; n_void int := 0; n_corr int := 0; n_hold int := 0; held jsonb := '[]'::jsonb; msg text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT p_stepup THEN PERFORM public.wf_err('step_up_required'); END IF;
  b := public.imp_lock_batch(p_batch, p_version);
  IF b.status <> 'applied' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an applied batch can be reverted (it is ' || b.status || ').'));
  END IF;
  IF b.register_key IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a register batch can be reverted today.'));
  END IF;
  IF b.uploaded_by <> actor AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'Only the person who uploaded the file or a System Admin can revert it.'));
  END IF;
  FOR r IN SELECT x.id, x.row_no, x.action, x.diff, coalesce(x.register_record_id, x.target_id) AS record_id, x.site_id, x.record_type
           FROM public.import_batch_rows x
           WHERE x.batch_id = p_batch AND x.decision IN ('approved', 'saved') AND coalesce(x.register_record_id, x.target_id) IS NOT NULL AND x.action IN ('create', 'update')
           ORDER BY x.row_no LOOP
    BEGIN
      PERFORM set_config('app.batch_row', r.id::text, true);
      SELECT * INTO rec FROM public.register_records WHERE id = r.record_id;
      IF NOT FOUND THEN
        n_hold := n_hold + 1; held := held || jsonb_build_array(jsonb_build_object('row_no', r.row_no, 'reason', 'The record is no longer there.'));
      ELSIF r.action = 'create' THEN
        IF rec.state IN ('entry', 'in_review', 'in_approval') THEN
          PERFORM public.reg_void_record(rec.id, rec.version, 'Revert of the import ' || b.file_name || ': ' || btrim(p_reason));
          n_void := n_void + 1;
        ELSE
          n_hold := n_hold + 1; held := held || jsonb_build_array(jsonb_build_object('row_no', r.row_no, 'reason', 'The created record is ' || rec.state || '; correct it in the register.'));
        END IF;
      ELSE
        old := (SELECT coalesce(jsonb_object_agg(k, v -> 'old'), '{}'::jsonb) FROM jsonb_each(coalesce(r.diff, '{}'::jsonb)) e(k, v));
        IF old = '{}'::jsonb THEN
          n_hold := n_hold + 1; held := held || jsonb_build_array(jsonb_build_object('row_no', r.row_no, 'reason', 'The row holds no old values to restore.'));
        ELSE
          PERFORM public.reg_save_record(b.register_key, rec.id, rec.version, rec.site_id, coalesce(r.record_type, rec.record_type),
            coalesce(rec.data, '{}'::jsonb) || old, rec.custom, rec.external_party_id, false);
          n_corr := n_corr + 1;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      n_hold := n_hold + 1; held := held || jsonb_build_array(jsonb_build_object('row_no', r.row_no, 'reason', left(msg, 300)));
    END;
  END LOOP;
  PERFORM set_config('app.batch_row', '', true);
  UPDATE public.import_batches SET status = 'undone', version = version + 1, closed_at = now() WHERE id = p_batch;
  PERFORM public.log_audit_write('import_batch_undo', 'import_batch', p_batch::text, NULL,
    jsonb_build_object('voided', n_void, 'corrected', n_corr, 'held', n_hold, 'status', 'undone'), btrim(p_reason));
  IF b.uploaded_by <> actor THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (b.uploaded_by, 'in_app', 'import_batch', 'Your upload was reverted',
            b.file_name || ': ' || n_void || ' records voided, ' || n_corr || ' corrections opened, ' || n_hold || ' rows left. ' || left(btrim(p_reason), 200),
            '/registers/' || b.register_key || '/batches/' || p_batch::text);
  END IF;
  RETURN jsonb_build_object('voided', n_void, 'corrected', n_corr, 'held', held, 'status', 'undone');
END $$;

COMMENT ON FUNCTION public.imp_undo_batch(uuid, integer, text, boolean) IS
  '1098 (FR-9): undo an applied register import batch (the declared door of the contract, with a step-up); the void hides, a correction goes through the flow, refusals are listed.';

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imp_undo_batch(uuid,integer,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;
