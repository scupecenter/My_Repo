-- 202701021235_webhook_replay_nonces (ARCH46-27): inbound provider webhooks expire.
-- Mirror: db/sql/202701021235_webhook_replay_nonces.sql (kept identical).
--
-- The e-sign callback and the ERP/tracker sync webhooks verify an HMAC over
-- `<timestamp>.<nonce>.<raw body>` (the API checks the signature and the
-- settings window first). This door is the nonce store behind that check: a
-- nonce is claimed once per integration kind, a second claim inside the
-- retention setting is a replay and is refused, and expired claims are
-- pruned on the next claim so retention is a real expiry, not a forever
-- list. Every claim and every refused replay is audited (ext_audit, 4296);
-- the nonce itself is stored only as its SHA-256, never in clear.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.webhook_nonces (
  kind       text NOT NULL CHECK (kind IN ('esign', 'erp', 'jira', 'teams')),
  nonce_hash text NOT NULL CHECK (nonce_hash ~ '^[0-9a-f]{64}$'),
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (kind, nonce_hash)
);
CREATE INDEX IF NOT EXISTS webhook_nonces_expires_idx ON public.webhook_nonces (expires_at);

-- Closed like the other external-integration tables (4296): writes only
-- through the audited door below, row security forced with a named-role
-- policy (9997: never PUBLIC), app role revoked here and in app_grants.sql.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_webhook_nonces_guarded'
                   AND tgrelid = 'public.webhook_nonces'::regclass AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER b_webhook_nonces_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.webhook_nonces '
      || 'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  END IF;
  EXECUTE 'ALTER TABLE public.webhook_nonces ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.webhook_nonces FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS webhook_nonces_definer ON public.webhook_nonces';
  EXECUTE format('CREATE POLICY webhook_nonces_definer ON public.webhook_nonces TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('sham_definer', 'sham_definer', 'sham_identity_owner', 'pmis_identity_owner',
                        'sham_reset_owner', 'pmis_reset_owner')));
  EXECUTE 'REVOKE ALL ON public.webhook_nonces FROM PUBLIC';
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.webhook_nonces TO %s',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('sham_definer', 'sham_definer')));
  EXECUTE format('GRANT SELECT, UPDATE ON public.webhook_nonces TO %s',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('sham_reset_owner', 'pmis_reset_owner')));
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
    EXECUTE format('REVOKE ALL ON public.webhook_nonces FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')));
  END IF;
END $$;

-- Server-only: claim one fresh nonce for one integration kind. The API has
-- already verified the signature over `<timestamp>.<nonce>.<raw body>` and
-- the timestamp inside the settings window; this door runs only as its
-- signed job, prunes expired claims, and answers claimed=false for a replay
-- (same kind + nonce inside retention, whatever body it now carries).
CREATE OR REPLACE FUNCTION public.webhook_nonce_claim(
  p_kind text, p_nonce_hash text, p_body_sha256 text, p_retention_seconds integer, p_ip text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_retention integer := LEAST(GREATEST(COALESCE(p_retention_seconds, 86400), 900), 2592000);
  v_claimed boolean;
BEGIN
  -- Door rule: a public webhook nonce door runs only as its signed job; the API verifies the signature first.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'webhook_nonce' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed webhook_nonce job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind NOT IN ('esign', 'erp', 'jira', 'teams')
     OR p_nonce_hash !~ '^[0-9a-f]{64}$' OR p_body_sha256 !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A webhook nonce claim needs its kind and hashes.'));
  END IF;
  PERFORM public.ext_require_enabled(p_kind);
  DELETE FROM public.webhook_nonces WHERE expires_at <= now();
  INSERT INTO public.webhook_nonces (kind, nonce_hash, body_sha256, expires_at)
  VALUES (p_kind, p_nonce_hash, p_body_sha256, now() + make_interval(secs => v_retention))
  ON CONFLICT (kind, nonce_hash) DO NOTHING
  RETURNING true INTO v_claimed;
  IF v_claimed IS NULL THEN
    PERFORM public.ext_audit('webhook_replay_refused', 'webhook_nonce', p_kind || ':' || left(p_nonce_hash, 16), NULL,
      jsonb_build_object('kind', p_kind, 'ip', left(COALESCE(p_ip, ''), 64)),
      'Inbound webhook replay refused: nonce already claimed inside its retention.');
    RETURN jsonb_build_object('claimed', false, 'duplicate', true);
  END IF;
  PERFORM public.ext_audit('webhook_nonce_claimed', 'webhook_nonce', p_kind || ':' || left(p_nonce_hash, 16), NULL,
    jsonb_build_object('kind', p_kind, 'retention_seconds', v_retention, 'ip', left(COALESCE(p_ip, ''), 64)),
    'Inbound webhook nonce claimed.');
  RETURN jsonb_build_object('claimed', true, 'duplicate', false, 'retention_seconds', v_retention);
END $$;

-- Audit a refused inbound webhook (bad/expired signature, stale timestamp):
-- the refusal itself is the record, no nonce or payload is stored.
CREATE OR REPLACE FUNCTION public.webhook_refusal_audit(p_kind text, p_reason text, p_ip text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Door rule: a public webhook refusal door runs only as its signed job; the API verified and refused first.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'webhook_nonce' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed webhook_nonce job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind NOT IN ('esign', 'erp', 'jira', 'teams') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown webhook kind.'));
  END IF;
  PERFORM public.ext_audit('webhook_refused', 'webhook_nonce', p_kind, NULL,
    jsonb_build_object('kind', p_kind, 'reason', left(COALESCE(p_reason, 'refused'), 120),
                       'ip', left(COALESCE(p_ip, ''), 64)),
    'Inbound webhook refused before processing.');
  RETURN jsonb_build_object('audited', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['webhook_nonce_claim(text,text,text,integer,text)',
                           'webhook_refusal_audit(text,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
        WHERE rolname IN ('sham_app', 'sham_app', 'sham_definer', 'sham_definer')));
  END LOOP;
END $$;

-- Data reset: KEEP (claimed nonces are replay-protection and audit history).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('webhook_nonces' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''webhook_nonces'', ');
  END IF;
END $$;
