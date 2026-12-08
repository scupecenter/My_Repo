-- 9399_github_repo_secret_gate (follow-up to 9398, #3102): the encrypted webhook secret no longer leaves the database before the signature check.
--
-- WHY. github_repo_for_full_name(text) was executable by the application role with no check and returned webhook_secret_enc (the
-- encrypted secret of the repository) for any known repository name, before the delivery signature was verified.
--
-- WHAT THIS CHANGES. A real webhook delivery works as before.
--   1. github_repo_for_full_name returns only id, full_name and active, and only inside the same signed 'github_webhook_lookup' context (no repository-name oracle for an ordinary session).
--   2. github_repo_secret(p_repo_id uuid) returns the encrypted secret. It refuses (42501) unless the transaction's signed context
--      (app_begin, 0069) names the job 'github_webhook_lookup'. The API opens that context for this one read, then verifies the HMAC;
--      the writers of 9398 need a different context, 'github_webhook', which the API opens only after the signature is valid.
--   3. Owners stay; the new function is owned by the owner of the existing github_* doors and executable by the application role
--      (the webhook runs as that role) and its owner, not PUBLIC.
-- Mirror: db/sql/9399_github_repo_secret_gate.sql (kept identical to prisma/migrations/9399_github_repo_secret_gate/migration.sql).

CREATE OR REPLACE FUNCTION github_repo_for_full_name(p_full_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_webhook_lookup' THEN
    RAISE EXCEPTION 'github repository lookup: a verified webhook lookup context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'full_name', r.full_name, 'active', r.active)
          FROM github_repos r WHERE r.full_name = lower(trim(p_full_name)));
END;
$$;

CREATE OR REPLACE FUNCTION github_repo_secret(p_repo_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_webhook_lookup' THEN
    RAISE EXCEPTION 'github repository secret: a verified webhook lookup context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT r.webhook_secret_enc FROM github_repos r WHERE r.id = p_repo_id AND r.active);
END;
$$;

DO $$
DECLARE o name;
BEGIN
  SELECT pg_get_userbyid(proowner) INTO o FROM pg_proc WHERE oid = 'public.github_event_seen(text, uuid, text, text, integer)'::regprocedure;
  EXECUTE format('ALTER FUNCTION github_repo_secret(uuid) OWNER TO %I', o);
  REVOKE ALL ON FUNCTION github_repo_secret(uuid) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION github_repo_secret(uuid) TO %I', o);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION github_repo_secret(uuid) TO pmis_app;
  END IF;
  IF position('webhook_secret_enc' IN pg_get_functiondef('public.github_repo_for_full_name(text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '9399: github_repo_for_full_name still returns the secret';
  END IF;
END $$;
