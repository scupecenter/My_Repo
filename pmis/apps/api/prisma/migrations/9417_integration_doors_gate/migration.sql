-- 9417_integration_doors_gate (audit batch 5): three doors that any pmis_app session could call with no check of who it is.
-- Mirror: apps/api/prisma/migrations/9417_integration_doors_gate/migration.sql (kept byte-identical).
--   esign_mark_sent      (4296) needs the same guard as esign_create: the e-signature integration is on and the caller may write it.
--   sync_event_mark      (4296) needs the same guard as sync_event_outbound (System Admin with admin.settings, step-up) and only marks an
--                        outbound event that is still queued (the push that created it records its result once). The only caller is
--                        POST /integrations/:kind/sync/links/:id/push, an authenticated request, so a signed job context does not fit
--                        (there is no sync worker); the actor check is the equivalent gate.
--   saml_assertion_seen  (4264) is internal to the SAML ACS: it opens only inside the signed saml_callback job context (as saml_link_user
--                        does since 9336); the ACS now starts that context for the replay probe.
-- No table, no permission key, no new function; the three keep their signatures, owners and grants.

CREATE OR REPLACE FUNCTION public.esign_mark_sent(p_id uuid, p_external_id text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('esign');
  PERFORM public.ext_require_write();
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft envelope can be sent.'));
  END IF;
  UPDATE public.esign_envelopes SET
    status = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'draft' END,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    last_error = p_error, version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO row;
  PERFORM public.ext_audit('esign_envelope_send', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'external_id', row.external_id, 'error', p_error),
    'E-signature provider send.');
  RETURN public.esign_envelope_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO ev FROM public.sync_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled(ev.system);
  IF ev.direction <> 'outbound' OR ev.status <> 'queued' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a queued outbound event can be marked.'));
  END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

CREATE OR REPLACE FUNCTION public.saml_assertion_seen(p_idp uuid, p_assertion_id text, p_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'saml_callback' THEN RAISE EXCEPTION 'saml callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.saml_used_assertions WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.saml_used_assertions (idp_id, assertion_id, expires_at)
  VALUES (p_idp, p_assertion_id, p_expires_at) ON CONFLICT (idp_id, assertion_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 0;
END $$;
