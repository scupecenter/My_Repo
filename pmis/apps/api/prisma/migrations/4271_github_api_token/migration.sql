-- FT-14 (4271): GitHub integration, API token scope. Stacks on 4263 (#3102, build/ft14-github-inbound): the webhook
-- secret and the PR/CI linking already exist; this slice adds the other credential the integration needs — a
-- per-repository GitHub API token for read-only calls to api.github.com (proving a registered repository is
-- reachable, and later on-demand reads of PR/CI state). The token is stored AES-256-GCM-encrypted with the TOTP
-- key (the same envelope as the webhook secret, AAD = repository name) and is never returned by any read; the list
-- answers only whether a token is stored, which scopes it declares, whether it last verified, and when.
-- The declared scopes are a closed list of read-only GitHub permissions; `metadata:read` is required, because the
-- test call (GET /repos/{full_name}) needs it. The token is used only for GETs: no write-back to GitHub, the
-- read-only-first brief of FT-14 still holds. No new table: the token lives on github_repos, so there is no
-- data-reset change, no app_grants.sql change (the 4263 REVOKE ALL ON github_repos already covers the new
-- columns) and no rls-allowlist change. The four new doors follow the 4263 grant pattern (owner pmis_definer,
-- REVOKE ALL FROM PUBLIC, EXECUTE TO pmis_app); unlike the 4263 webhook-secret door, which the unauthenticated
-- webhook must read after its HMAC check, the two token doors additionally require System Admin (admin.settings)
-- inside the database (audit 1193), because their only caller is the admin-guarded token test.
ALTER TABLE github_repos
  ADD COLUMN api_token_enc TEXT,
  ADD COLUMN api_token_scopes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN api_token_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (api_token_status IN ('unknown', 'valid', 'invalid')),
  ADD COLUMN api_token_last_verified_at TIMESTAMPTZ,
  ADD CONSTRAINT github_repos_token_scopes_check
    CHECK (api_token_scopes <@ ARRAY['metadata:read', 'contents:read', 'pull_requests:read', 'checks:read']::text[]);

-- GET /settings/integrations/github/repos (patched in place, 4271): the row now also says whether an API token is
-- stored, which scopes it declares, whether it last verified, and when. The token itself is never returned.
CREATE OR REPLACE FUNCTION github_repo_json(p github_repos)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'active', p.active,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version,
    'links', (SELECT count(*) FROM github_links l WHERE l.repo_id = p.id),
    'has_api_token', p.api_token_enc IS NOT NULL,
    'api_token_scopes', p.api_token_scopes,
    'api_token_status', p.api_token_status,
    'api_token_last_verified_at', p.api_token_last_verified_at)
$$;

-- POST /settings/integrations/github/repos/:id/token: stores (or rotates, on a second save) the repository's
-- GitHub API token. The service encrypts the token before it reaches this door. A token without
-- `metadata:read` is refused: the test call cannot work without it, and a token saved without it would only fail
-- later, misleadingly. Saving a token resets its verification: it is `unknown` until a test proves otherwise.
CREATE OR REPLACE FUNCTION github_token_save(p_repo_id uuid, p_token_enc text, p_scopes text[], p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_scopes text[] := COALESCE(p_scopes, '{}');
  v_row github_repos;
BEGIN
  PERFORM calc_require_reason(p_reason);
  PERFORM calc_require_admin('admin.settings', true);
  IF NULLIF(p_token_enc, '') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/api_token","code":"invalid","message":"An API token is required."}]}';
  END IF;
  IF NOT (v_scopes <@ ARRAY['metadata:read', 'contents:read', 'pull_requests:read', 'checks:read']::text[]) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/scopes","code":"invalid","message":"A scope is not one of metadata:read, contents:read, pull_requests:read, checks:read."}]}';
  END IF;
  IF NOT ('metadata:read' = ANY(v_scopes)) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/scopes","code":"invalid","message":"metadata:read is required: the test call reads the repository."}]}';
  END IF;
  SELECT * INTO v_row FROM github_repos WHERE id = p_repo_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  UPDATE github_repos
  SET api_token_enc = p_token_enc, api_token_scopes = v_scopes, api_token_status = 'unknown',
      api_token_last_verified_at = NULL, updated_at = now(), version = github_repos.version + 1
  WHERE id = p_repo_id RETURNING * INTO v_row;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_token_saved', 'github_repo', p_repo_id::text,
    jsonb_build_object('full_name', v_row.full_name, 'api_token_scopes', v_row.api_token_scopes), p_reason, app_actor());
  RETURN github_repo_json(v_row);
END;
$$;

-- DELETE /settings/integrations/github/repos/:id/token: clears the stored API token. Revoking a repository that
-- holds no token is a no-op success (and writes no audit row: nothing changed).
CREATE OR REPLACE FUNCTION github_token_revoke(p_repo_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_repos;
  v_had_token boolean;
BEGIN
  PERFORM calc_require_reason(p_reason);
  PERFORM calc_require_admin('admin.settings', true);
  SELECT * INTO v_row FROM github_repos WHERE id = p_repo_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  v_had_token := v_row.api_token_enc IS NOT NULL;
  UPDATE github_repos
  SET api_token_enc = NULL, api_token_scopes = '{}', api_token_status = 'unknown',
      api_token_last_verified_at = NULL, updated_at = now(), version = github_repos.version + 1
  WHERE id = p_repo_id RETURNING * INTO v_row;
  IF v_had_token THEN
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason, actor_id)
    VALUES ('github_token_revoked', 'github_repo', p_repo_id::text,
      jsonb_build_object('full_name', v_row.full_name), p_reason, app_actor());
  END IF;
  RETURN github_repo_json(v_row);
END;
$$;

-- The service's read of a stored token (for the test call only): the row for a repository id, token included, so
-- the service can decrypt it. System Admin only (admin.settings): the token leaves the database only under an
-- admin session. The test endpoint is admin-guarded and this door re-checks in the database, so no app caller
-- can read the token without admin (audit 1193). The table itself is closed to the app role; this door is the
-- only way the token leaves the database, and the service never returns or logs it.
CREATE OR REPLACE FUNCTION github_token_for_repo(p_repo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row jsonb;
BEGIN
  PERFORM calc_require_admin('admin.settings', true);
  SELECT jsonb_build_object('id', r.id, 'full_name', r.full_name, 'active', r.active,
    'api_token_enc', r.api_token_enc, 'api_token_scopes', r.api_token_scopes)
  INTO v_row
  FROM github_repos r WHERE r.id = p_repo_id;
  RETURN v_row;
END;
$$;

-- The test call's record of its outcome: the verification status and time on the repository row. A test never
-- changes the token itself. Returns NULL when the repository holds no token. System Admin only
-- (admin.settings): only the admin-guarded test call may mark a verification (audit 1193).
CREATE OR REPLACE FUNCTION github_token_verify_mark(p_repo_id uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_repos;
BEGIN
  PERFORM calc_require_admin('admin.settings', true);
  IF p_status NOT IN ('unknown', 'valid', 'invalid') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/api_token_status","code":"invalid","message":"The token status is not one of unknown, valid, invalid."}]}';
  END IF;
  UPDATE github_repos
  SET api_token_status = p_status, api_token_last_verified_at = now(), updated_at = now()
  WHERE id = p_repo_id AND api_token_enc IS NOT NULL RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN github_repo_json(v_row);
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['github_repo_json(github_repos)',
      'github_token_save(uuid, text, text[], text)', 'github_token_revoke(uuid, text)',
      'github_token_for_repo(uuid)', 'github_token_verify_mark(uuid, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION github_token_save(uuid, text, text[], text), github_token_revoke(uuid, text),
      github_token_for_repo(uuid), github_token_verify_mark(uuid, text)
      TO pmis_app;
  END IF;
END $$;
