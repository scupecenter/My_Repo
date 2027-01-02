-- 202701021505_esign_late_binding: late binding for 202701021504_esign_envelope_lifecycle (carrier #3901; renumbered from 9985 on the union with main c637b879ab86 because 9985 is connect_mobile_activation on main; 999947 verified free on main and in the reservations registry, sorts after 4296/9178/9619-9627 and after the 9998 definer doors).
-- Mirror: db/sql/202701021505_esign_late_binding.sql (kept identical to prisma/migrations/202701021505_esign_late_binding/migration.sql).
--
-- WHY. Migrations apply in lexicographic name order, so 12314 replays before
-- 4296_external_integrations_releases. 12314 therefore pre-creates the 4296
-- prerequisites it builds on (ext_integration_settings, esign_envelopes, the
-- ext_* helpers, byte-identical to 4296) and applies in full; but 4296 then
-- re-installs its original esign envelope doors (esign_envelope_json,
-- esign_create, esign_list, esign_get, esign_mark_sent, esign_callback),
-- overwriting the lifecycle doors from 12314 on a fresh install. This
-- migration sorts after 4296, 9178 (RLS) and 9619-9627 and restores the
-- 12314 lifecycle doors byte-identically as the final definitions, and
-- re-asserts their guarded triggers, RLS, owners and grants. On an existing
-- database where 12314 already applied after 4296, every statement here is
-- an identical replacement or a guarded no-op. No new table, role or default;
-- the e-sign integration stays off by default.

CREATE OR REPLACE FUNCTION public.esign_envelope_json(p public.esign_envelopes) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_signed integer; v_total integer;
BEGIN
  SELECT count(*) FILTER (WHERE status = 'signed'), count(*) INTO v_signed, v_total
  FROM public.esign_signers WHERE envelope_id = p.id;
  RETURN jsonb_build_object('id', p.id, 'provider', p.provider, 'external_id', p.external_id,
    'subject', p.subject, 'document_ref', p.document_ref, 'record_register', p.record_register,
    'record_id', p.record_id, 'status', p.status,
    'signers', COALESCE((SELECT jsonb_agg(public.esign_signer_json(s) ORDER BY s.seq)
      FROM public.esign_signers s WHERE s.envelope_id = p.id), p.signers),
    'signed_count', v_signed, 'signer_count', v_total, 'quorum', p.quorum,
    'routing_mode', p.routing_mode, 'requirement', p.requirement,
    'assurance_level', p.assurance_level,
    'scope_kind', p.scope_kind, 'scope_id', p.scope_id, 'party_ref', p.party_ref,
    'project_ref', p.project_ref, 'document_type_code', p.document_type_code,
    'policy_role', p.policy_role, 'adapter_id', p.adapter_id,
    'document_sha256', p.document_sha256, 'source_file_id', p.source_file_id,
    'policy_snapshot', p.policy_snapshot,
    'sent_at', p.sent_at, 'expires_at', p.expires_at) || jsonb_build_object(
    'reminder_interval_hours', p.reminder_interval_hours, 'max_reminders', p.max_reminders,
    'reminder_count', p.reminder_count, 'next_reminder_at', p.next_reminder_at,
    'last_reminder_at', p.last_reminder_at, 'completed_at', p.completed_at,
    'certificate_ref', p.certificate_ref, 'signed_document_ref', p.signed_document_ref,
    'landing_status', p.landing_status, 'landed_file_id', p.landed_file_id,
    'landed_sha256', p.landed_sha256,
    'landed_at', p.landed_at, 'landing_error', p.landing_error,
    'voided_at', p.voided_at, 'voided_by', p.voided_by, 'void_reason', p.void_reason,
    'supersedes_id', p.supersedes_id, 'superseded_by_id', p.superseded_by_id,
    'approval_level', p.approval_level, 'returned_at', p.returned_at,
    'return_reason', p.return_reason, 'escalated_at', p.escalated_at,
    'resend_count', p.resend_count,
    'steering_decision_id', p.steering_decision_id,
    'steering_submission_id', p.steering_submission_id,
    'steering_decision_sha256', p.steering_decision_sha256,
    'steering_evidence_pack_sha256', p.steering_evidence_pack_sha256,
    'trust_event', p.trust_event,
    'pdf_crypto_verified', p.pdf_crypto_verified,
    'pdf_crypto_detail', p.pdf_crypto_detail,
    'fingerprint_match', (p.document_sha256 IS NOT NULL
      AND (p.steering_decision_id IS NULL
           OR p.document_sha256 = p.steering_decision_sha256)),
    'digitally_signed', (p.status = 'completed' AND v_signed >= p.quorum
      AND p.assurance_level >= 2 AND p.document_sha256 IS NOT NULL
      AND (p.steering_decision_id IS NULL
           OR p.document_sha256 = p.steering_decision_sha256)
      AND p.landing_status IN ('landed', 'not_applicable')
      AND (p.assurance_level < 3 OR p.pdf_crypto_verified)),
    'approval_owner', CASE WHEN p.steering_decision_id IS NOT NULL
      THEN 'steering_committee_register' ELSE 'approval_engine' END,
    'last_error', p.last_error, 'created_by', p.created_by,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version);
END $$;

CREATE OR REPLACE FUNCTION public.esign_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.esign_envelope_json(public.esign_create_internal(p_json, p_reason, NULL));
END $$;

-- Paged envelope list restored as the final definition (same door as 12314):
-- limit/offset walk the whole table, no fixed row ceiling; the zero-argument
-- capped overload 4296 re-installs is dropped, never left beside it.
DROP FUNCTION IF EXISTS public.esign_list();
CREATE OR REPLACE FUNCTION public.esign_list(p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_envelope_json(e) ORDER BY e.created_at DESC)
    FROM (SELECT * FROM public.esign_envelopes ORDER BY created_at DESC
          LIMIT v_limit OFFSET v_offset) e), '[]'::jsonb),
    'total', (SELECT count(*) FROM public.esign_envelopes),
    'limit', v_limit, 'offset', v_offset);
END $$;

CREATE OR REPLACE FUNCTION public.esign_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.ext_require_read();
  ELSIF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    RAISE EXCEPTION 'permission denied: envelope reads need a person or the esign_sweep job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.esign_envelope_json(row);
END $$;

-- Server-only: records the provider send result; activates the first signer (sequential) or all
-- signers (parallel), starts the deadline and the reminder clock.
CREATE OR REPLACE FUNCTION public.esign_mark_sent(p_id uuid, p_external_id text, p_error text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_days integer;
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.ext_require_write();
  ELSIF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    RAISE EXCEPTION 'permission denied: send results need a person or the esign_sweep job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft envelope can be sent.'));
  END IF;
  IF p_error IS NULL AND row.external_id IS NOT NULL
     AND NULLIF(btrim(COALESCE(p_external_id, '')), '') IS DISTINCT FROM row.external_id THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'This envelope already has a provider envelope; a second send is refused.'));
  END IF;
  IF p_error IS NULL THEN
    PERFORM public.ext_require_enabled('esign');
    IF row.adapter_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.esign_provider_adapters a WHERE a.id = row.adapter_id AND a.enabled) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object(
        'detail', 'The e-sign provider adapter for this envelope is disabled; sending is blocked.'));
    END IF;
  END IF;
  v_days := COALESCE(NULLIF(row.policy_snapshot->>'expiry_days', '')::integer, 14);
  UPDATE public.esign_envelopes SET
    status = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'draft' END,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    last_error = p_error, version = version + 1, updated_at = now(),
    sent_at = CASE WHEN p_error IS NULL THEN now() ELSE sent_at END,
    expires_at = CASE WHEN p_error IS NULL THEN now() + make_interval(days => v_days) ELSE expires_at END,
    next_reminder_at = CASE WHEN p_error IS NULL AND max_reminders > 0
      THEN now() + make_interval(hours => reminder_interval_hours) ELSE next_reminder_at END
    WHERE id = p_id RETURNING * INTO row;
  IF p_error IS NULL THEN
    UPDATE public.esign_signers SET status = 'active', updated_at = now()
    WHERE envelope_id = p_id AND status = 'pending'
      AND (row.routing_mode = 'parallel' OR seq = 1);
    PERFORM public.esign_notify(row, 'esign_sent', 'E-signature envelope sent',
      row.subject || ' was sent for signing.');
  END IF;
  PERFORM public.ext_audit('esign_envelope_send', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'external_id', row.external_id, 'error', p_error,
      'expires_at', row.expires_at), 'E-signature provider send.');
  RETURN public.esign_envelope_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.esign_callback(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.esign_envelopes%ROWTYPE;
  v_status text := lower(btrim(COALESCE(p_json->>'status', p_json->>'event_type', '')));
  v_provider text := COALESCE(NULLIF(btrim(p_json->>'_provider'), ''), 'generic');
  v_key text := NULLIF(btrim(COALESCE(p_json->>'_idempotency_key',
                                      p_json->>'event_id', p_json->>'idempotency_key', '')), '');
  v_hash text := NULLIF(lower(btrim(COALESCE(p_json->>'_payload_hash', ''))), '');
  v_event public.esign_webhook_events%ROWTYPE;
  v_signer public.esign_signers%ROWTYPE;
  v_signed integer; v_pending integer; v_detail text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed esign_callback job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- No ext_require_enabled here on purpose: disabling a provider blocks new work, it never
  -- invalidates or freezes an envelope that already exists (item 10).
  IF v_status NOT IN ('sent', 'delivered', 'partially_signed', 'signer_signed', 'signed',
                      'completed', 'signer_declined', 'declined', 'voided', 'expired') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown envelope status.'));
  END IF;
  IF v_key IS NULL OR v_hash IS NULL OR v_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'A signed callback needs an idempotency key and payload hash.'));
  END IF;
  SELECT * INTO row FROM public.esign_envelopes
  WHERE external_id = btrim(p_json->>'external_id') FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- Idempotency: same key + same signed bytes = duplicate, return unchanged. Same key with
  -- different bytes is a forgery/replay attempt and is refused.
  SELECT * INTO v_event FROM public.esign_webhook_events
  WHERE provider = v_provider AND idempotency_key = v_key;
  IF FOUND THEN
    IF v_event.payload_hash <> v_hash THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'Idempotency key reused with a different payload.'));
    END IF;
    RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', true,
      'event_outcome', v_event.outcome);
  END IF;
  -- Late or closed: voided/superseded/declined/expired never move again; a completed envelope
  -- only accepts the same completion again (landing stays once). Past-deadline arrivals expire
  -- the envelope and are rejected.
  IF row.status IN ('voided', 'superseded', 'declined', 'expired') THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'envelope already ' || row.status);
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'The envelope is already ' || row.status || '; late callbacks are rejected.'));
  END IF;
  IF row.status IN ('sent', 'delivered', 'partially_signed')
     AND row.expires_at IS NOT NULL AND row.expires_at < now()
     AND v_status <> 'expired' THEN
    UPDATE public.esign_signers SET status = 'expired', updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = 'expired', next_reminder_at = NULL,
      returned_at = now(), return_reason = 'deadline passed',
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'past deadline; envelope expired');
    PERFORM public.ext_audit('esign_envelope_expired', 'esign_envelope', row.id::text, NULL,
      jsonb_build_object('status', 'expired'), 'Deadline passed before the provider callback.');
    PERFORM public.esign_notify(row, 'esign_expired', 'E-signature envelope expired',
      row.subject || ' expired before signing completed.');
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'The envelope deadline has passed; the late callback is rejected.'));
  END IF;
  IF row.status = 'completed' AND v_status NOT IN ('completed', 'signed') THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'envelope already completed');
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'The envelope is already completed.'));
  END IF;
  IF row.status = 'draft' THEN
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'A draft envelope has not been sent to the provider.'));
  END IF;
  -- Tamper negative: a callback echoing a different document fingerprint than the
  -- frozen one is refused and recorded; it never completes another version.
  IF NULLIF(lower(btrim(COALESCE(p_json->>'document_sha256', ''))), '') IS NOT NULL
     AND lower(btrim(p_json->>'document_sha256')) IS DISTINCT FROM row.document_sha256 THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'document fingerprint mismatch');
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Callback document fingerprint does not match the frozen envelope fingerprint.'));
  END IF;

  -- Signer-level events.
  IF v_status IN ('signer_signed', 'signer_declined') THEN
    SELECT * INTO v_signer FROM public.esign_signers
    WHERE envelope_id = row.id
      AND (lower(email) = lower(btrim(COALESCE(p_json->>'signer_email', '')))
           OR (NULLIF(btrim(COALESCE(p_json->>'provider_signer_id', '')), '') IS NOT NULL
               AND provider_signer_id = btrim(p_json->>'provider_signer_id')))
    FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'unknown signer');
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'The callback names a signer who is not on this envelope.'));
    END IF;
    IF v_signer.status = 'signed' AND v_status = 'signer_signed' THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'processed',
              'signer already signed');
      RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', true);
    END IF;
    IF v_signer.status <> 'active' THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'signer not active: ' || v_signer.status);
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'This signer is not the active signer (sequential order or already closed).'));
    END IF;
    IF v_status = 'signer_signed' THEN
      UPDATE public.esign_signers SET status = 'signed', signed_at = now(), updated_at = now(),
        provider_signer_id = COALESCE(NULLIF(btrim(COALESCE(p_json->>'provider_signer_id', '')), ''),
                                      provider_signer_id)
      WHERE id = v_signer.id;
      -- Sequential: hand over to the next signer.
      IF row.routing_mode = 'sequential' THEN
        UPDATE public.esign_signers SET status = 'active', updated_at = now()
        WHERE envelope_id = row.id AND status = 'pending'
          AND seq = (SELECT min(seq) FROM public.esign_signers
                     WHERE envelope_id = row.id AND status = 'pending');
      END IF;
    ELSE
      UPDATE public.esign_signers SET status = 'declined', declined_at = now(), updated_at = now(),
        decline_reason = NULLIF(left(btrim(COALESCE(p_json->>'decline_reason', '')), 1000), '')
      WHERE id = v_signer.id;
    END IF;
  END IF;

  SELECT count(*) FILTER (WHERE status = 'signed'),
         count(*) FILTER (WHERE status IN ('pending', 'active'))
  INTO v_signed, v_pending FROM public.esign_signers WHERE envelope_id = row.id;

  -- Envelope-level outcome: quorum decides completion; decline closes only when quorum is
  -- unreachable (or the chain is sequential); provider void/expire are honoured forward-only.
  IF v_status IN ('voided', 'expired') THEN
    UPDATE public.esign_signers SET status = v_status, updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = v_status, next_reminder_at = NULL,
      voided_at = CASE WHEN v_status = 'voided' THEN now() ELSE voided_at END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  ELSIF v_status = 'signer_declined' OR v_status = 'declined' THEN
    IF v_status = 'declined' THEN
      UPDATE public.esign_signers SET status = 'declined', declined_at = now(), updated_at = now()
      WHERE envelope_id = row.id AND status IN ('pending', 'active');
      v_pending := 0;
    END IF;
    IF row.routing_mode = 'sequential' OR v_signed + v_pending < row.quorum THEN
      UPDATE public.esign_envelopes SET status = 'declined', next_reminder_at = NULL,
        returned_at = now(), return_reason = 'declined by signer',
        version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
      PERFORM public.esign_notify(row, 'esign_declined', 'E-signature declined',
        row.subject || ' was declined.');
    ELSE
      UPDATE public.esign_envelopes SET status = 'partially_signed',
        version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    END IF;
  ELSIF v_signed >= row.quorum OR v_status IN ('completed', 'signed') THEN
    IF v_status IN ('completed', 'signed') AND v_signed < row.quorum THEN
      -- Provider says complete but our signer ledger disagrees: fail closed, do not complete.
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'quorum not met: ' || v_signed || '/' || row.quorum);
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'Provider completion refused: signer quorum is not met.'));
    END IF;
    UPDATE public.esign_signers SET status = 'not_required', updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = 'completed', completed_at = now(),
      next_reminder_at = NULL,
      certificate_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''),
                                 certificate_ref),
      signed_document_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'signed_document_ref', '')), ''),
                                     signed_document_ref),
      last_error = NULL, version = version + 1, updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    row := public.esign_land_internal(row,
      CASE WHEN jsonb_typeof(p_json->'signed_document') = 'object'
           THEN p_json->'signed_document' ELSE NULL END);
    IF row.steering_decision_id IS NOT NULL THEN
      UPDATE public.esign_envelopes SET trust_event = jsonb_build_object(
          'event_type', 'steering.decision.esign_completed',
          'envelope_id', row.id, 'steering_decision_id', row.steering_decision_id,
          'steering_submission_id', row.steering_submission_id,
          'decision_sha256', row.steering_decision_sha256,
          'evidence_pack_sha256', row.steering_evidence_pack_sha256,
          'document_sha256', row.document_sha256,
          'assurance_level', row.assurance_level, 'signed_count', v_signed,
          'quorum', row.quorum, 'landing_status', row.landing_status,
          'landed_file_id', row.landed_file_id,
          'certificate_ref', row.certificate_ref,
          'pdf_crypto_verified', row.pdf_crypto_verified,
          'approval_owner', 'steering_committee_register', 'approval_effect', 'none',
          'completed_at', row.completed_at), updated_at = now()
      WHERE id = row.id RETURNING * INTO row;
    END IF;
    PERFORM public.esign_notify(row, 'esign_completed', 'E-signature completed',
      row.subject || ' reached quorum and completed.');
  ELSIF v_signed > 0 OR v_status = 'partially_signed' THEN
    UPDATE public.esign_envelopes SET status = 'partially_signed',
      certificate_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''),
                                 certificate_ref),
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    PERFORM public.esign_notify(row, 'esign_signer_signed', 'A signer signed',
      row.subject || ': ' || v_signed || ' of ' || row.quorum || ' required signatures.');
  ELSE
    UPDATE public.esign_envelopes SET
      status = CASE WHEN v_status = 'delivered' THEN 'delivered' ELSE status END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  END IF;

  INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
      external_id, event_type, outcome, detail)
  VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'processed',
          'status=' || row.status);
  PERFORM public.ext_audit('esign_envelope_callback', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'event', v_status, 'signed_count', v_signed,
      'quorum', row.quorum, 'landing_status', row.landing_status),
    'E-signature provider callback.');
  RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', false);
END $$;

-- Widened envelope status vocabulary (12314), re-asserted after 4296.
ALTER TABLE public.esign_envelopes DROP CONSTRAINT IF EXISTS esign_envelopes_status_check;
ALTER TABLE public.esign_envelopes ADD CONSTRAINT esign_envelopes_status_check
  CHECK (status IN ('draft', 'sent', 'delivered', 'partially_signed', 'completed',
                    'declined', 'voided', 'expired', 'superseded'));

-- Guarded + RLS-closed, re-asserted for every e-sign table (4296 + 9178 pattern).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_test_runs', 'esign_provider_adapters', 'esign_policy_rules',
      'esign_signers', 'esign_webhook_events', 'esign_envelopes'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, pmis_identity_owner, '
      'pmis_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, sham_app' ELSE 'sham_app' END);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Data reset: KEEP, re-asserted (12314 patches; position-guarded no-ops when present).
DO $$
DECLARE def text; marker text := '''api_tokens'', '; changed boolean := false;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  -- INT-02: both replacements for this one signature apply to one text
  -- and EXECUTE once; no intermediate body is ever recompiled.
  IF position('esign_test_runs' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    def := replace(def, marker, marker || '''esign_test_runs'', ');
    changed := true;
  END IF;
  IF position('esign_signers' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    def := replace(def, marker, marker ||
      '''esign_provider_adapters'', ''esign_policy_rules'', ''esign_signers'', ' ||
      '''esign_webhook_events'', ');
    changed := true;
  END IF;
  IF changed THEN EXECUTE def; END IF;
END $$;


-- A rejected callback raises inside esign_callback, so its in-transaction
-- webhook-event insert rolls back with the refusal. The service records the
-- rejection through this door in its own transaction after the refusal, so
-- the ledger keeps forged/stale/out-of-order/late attempts (one row per
-- provider + idempotency key, never a second row for a duplicate).
CREATE OR REPLACE FUNCTION public.esign_webhook_rejected_record(p_json jsonb, p_detail text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_envelope uuid;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed esign_callback job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id INTO v_envelope FROM public.esign_envelopes
  WHERE external_id = btrim(p_json->>'external_id');
  INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
      external_id, event_type, outcome, detail)
  VALUES (COALESCE(NULLIF(btrim(p_json->>'_provider'), ''), 'generic'),
          btrim(p_json->>'_idempotency_key'),
          lower(btrim(p_json->>'_payload_hash')), v_envelope,
          btrim(p_json->>'external_id'),
          lower(btrim(COALESCE(p_json->>'status', p_json->>'event_type', 'unknown'))),
          'rejected', left(COALESCE(p_detail, 'callback rejected'), 500))
  ON CONFLICT (provider, idempotency_key) DO NOTHING;
  RETURN jsonb_build_object('recorded', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ext_guarded()', 'ext_enabled(text)', 'ext_require_enabled(text)',
      'ext_can_read()', 'ext_can_write()', 'ext_require_read()', 'ext_require_write()',
      'ext_audit(text,text,text,jsonb,jsonb,text)',
      'esign_envelope_json(esign_envelopes)', 'esign_create(jsonb,text)', 'esign_list(integer,integer)',
      'esign_get(uuid)', 'esign_mark_sent(uuid,text,text)', 'esign_callback(jsonb)',
      'esign_webhook_rejected_record(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.esign_create(jsonb, text), public.esign_list(integer, integer),
      public.esign_get(uuid), public.esign_mark_sent(uuid, text, text),
      public.esign_callback(jsonb), public.esign_webhook_rejected_record(jsonb, text)
      TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('esign_late_binding_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'esign_envelope_lifecycle',
          'tables', jsonb_build_array('esign_test_runs', 'esign_provider_adapters',
            'esign_policy_rules', 'esign_signers', 'esign_webhook_events')),
        'E-signature lifecycle doors restored as final after 4296 in lexicographic replay (migration 999947 late binding for 12314).');
