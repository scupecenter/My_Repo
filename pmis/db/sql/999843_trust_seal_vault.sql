-- 999843_trust_seal_vault (package 39, carrier #4051): the trust seal key
-- moves off the environment. A random seal key is wrapped under a scrypt
-- key from the System Admin's screen-entered passphrase and stored as the
-- seal_vault row of trust_activation_secrets (salt + wrapped key +
-- fingerprint only). Legacy v1 secret envelopes keep opening through the
-- compatibility path and are re-sealed as v2 after unlock; no existing
-- secret breaks. FILE_ENC_KEY is no longer required to boot.
-- Mirror: db/sql/999843_trust_seal_vault.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.trust_activation_secrets'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%key_provider%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.trust_activation_secrets DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE public.trust_activation_secrets
    ADD CONSTRAINT trust_activation_secrets_kind_check
    CHECK (kind IN ('key_provider','verifiable_credential','excel_signing','vendor_keys','seal_vault'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.trust_secret_save(p_kind text, p_secret_enc text, p_clear boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust secret: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('key_provider','verifiable_credential','excel_signing','vendor_keys','seal_vault') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_clear THEN
    DELETE FROM public.trust_activation_secrets WHERE kind = p_kind;
    RETURN false;
  END IF;
  IF p_secret_enc IS NULL OR char_length(p_secret_enc) < 10 THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.trust_activation_secrets (kind, secret_enc, updated_by)
  VALUES (p_kind, p_secret_enc, public.app_actor())
  ON CONFLICT (kind) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.trust_secret_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'key_provider', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'key_provider'),
    'verifiable_credential', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'verifiable_credential'),
    'excel_signing', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'excel_signing'),
    'vendor_keys', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'vendor_keys'),
    'seal_vault', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'seal_vault'),
    'legacy_secrets', (SELECT count(*)::int FROM public.trust_activation_secrets
      WHERE kind <> 'seal_vault' AND secret_enc LIKE 'v1:%'))
$$;

DO $$
DECLARE r text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['trust_secret_save(text, text, boolean)','trust_secret_status()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
