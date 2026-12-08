-- 9397_github_repo_save_keep_secret (PROP-GITHUB-REGION-SETTINGS). Mirror: db/sql/9397_github_repo_save_keep_secret.sql (byte-identical).
-- Depends on 4263_github_inbound (github_repos, github_repo_save). Stacked on PR #3102.
--
-- WHY. github_repo_save required the webhook secret on every call, so picking a different region (or pausing a repository) from the
-- Settings page would have rotated the secret and broken the GitHub webhook until the new secret was pasted into GitHub.
--
-- WHAT. One CREATE OR REPLACE of github_repo_save(jsonb, text). A missing webhook_secret_enc is accepted ONLY for a repository that
-- already exists and leaves its stored secret untouched; a NEW repository still requires it (same error as before). Everything else is
-- the 4263 body: the reason, the admin.settings edit gate (calc_require_admin), the region check, the name check, the audit row, the
-- owner (pmis_definer, kept by CREATE OR REPLACE) and the EXECUTE grants (kept). The audit row gains secret_rotated (true or false).
-- No table, column, RLS policy, permission key or grant changes. Idempotent.
CREATE OR REPLACE FUNCTION github_repo_save(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text := lower(trim(p_json->>'full_name'));
  v_row github_repos;
  v_has_region boolean := p_json ? 'region_id';
  v_region integer := NULLIF(p_json->>'region_id', '')::integer;
  v_secret text := NULLIF(p_json->>'webhook_secret_enc', '');
  v_exists boolean;
BEGIN
  PERFORM calc_require_reason(p_reason);
  PERFORM calc_require_admin('admin.settings', true);
  IF v_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM regions WHERE id = v_region) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/region_id","code":"invalid","message":"The region does not exist."}]}';
  END IF;
  IF v_name !~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/full_name","code":"invalid","message":"The repository must be owner/name."}]}';
  END IF;
  SELECT EXISTS (SELECT 1 FROM github_repos WHERE full_name = v_name) INTO v_exists;
  IF v_secret IS NULL AND NOT v_exists THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/webhook_secret","code":"invalid","message":"A webhook secret is required."}]}';
  END IF;
  IF v_secret IS NULL THEN
    -- an existing repository, no new secret: the stored secret stays as it is
    UPDATE github_repos
       SET active = COALESCE((p_json->>'active')::boolean, active),
           region_id = CASE WHEN v_has_region THEN v_region ELSE region_id END,
           updated_at = now(), version = version + 1
     WHERE full_name = v_name
     RETURNING * INTO v_row;
  ELSE
    INSERT INTO github_repos (full_name, webhook_secret_enc, active, region_id, created_by)
    VALUES (v_name, v_secret, COALESCE((p_json->>'active')::boolean, true), v_region, app_actor())
    ON CONFLICT (full_name) DO UPDATE
      SET webhook_secret_enc = EXCLUDED.webhook_secret_enc, active = EXCLUDED.active,
          region_id = CASE WHEN v_has_region THEN EXCLUDED.region_id ELSE github_repos.region_id END,
          updated_at = now(), version = github_repos.version + 1
    RETURNING * INTO v_row;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_saved', 'github_repo', v_row.id::text,
    jsonb_build_object('full_name', v_row.full_name, 'active', v_row.active, 'region_id', v_row.region_id, 'secret_rotated', v_secret IS NOT NULL), p_reason, app_actor());
  RETURN github_repo_json(v_row);
END;
$$;
