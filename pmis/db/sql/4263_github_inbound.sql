-- FT-14 (4263): GitHub integration, inbound only. A webhook receiver for one repository at a time: GitHub posts
-- PR and CI events, the API verifies the HMAC signature with the stored webhook secret, records the delivery (so a
-- redelivery is never processed twice) and links the PR to a task or a record by reference (task:<uuid> /
-- record:<key>:<uuid> in the PR title or body). Read-only first: nothing is written back to GitHub, and the task and
-- record ids are references, not foreign keys — a task or record can be deleted without breaking the link history.
-- This is the GitHub adapter. It stands alone until the generic inbound webhook receiver (FT-06, #2101→#2139→#2142)
-- lands; when it does, this adapter plugs into it and the route below becomes its handler.
CREATE TABLE github_repos (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name          TEXT NOT NULL UNIQUE CHECK (full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  webhook_secret_enc TEXT NOT NULL,
  active             BOOLEAN NOT NULL DEFAULT true,
  region_id          INTEGER REFERENCES regions (id),  -- the one region this repository may link tasks and records in; NULL links none (set by a System Admin)
  created_by         UUID NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  version            INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE github_links (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id          UUID NOT NULL REFERENCES github_repos (id) ON DELETE CASCADE,
  pr_number        INTEGER NOT NULL CHECK (pr_number > 0),
  pr_title         TEXT NOT NULL DEFAULT '',
  pr_url           TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed', 'merged')),
  ci_status        TEXT NOT NULL DEFAULT 'unknown' CHECK (ci_status IN ('pending', 'success', 'failure', 'unknown')),
  task_id          UUID,
  record_register  TEXT,
  record_id        UUID,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repo_id, pr_number)
);
CREATE INDEX github_links_task_idx ON github_links (task_id);
CREATE INDEX github_links_record_idx ON github_links (record_register, record_id);
CREATE TABLE github_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id  TEXT NOT NULL UNIQUE,
  repo_id      UUID NOT NULL REFERENCES github_repos (id) ON DELETE CASCADE,
  event        TEXT NOT NULL,
  action       TEXT,
  pr_number    INTEGER,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed    BOOLEAN NOT NULL DEFAULT false,
  note         TEXT
);
CREATE INDEX github_events_repo_idx ON github_events (repo_id, received_at DESC);

CREATE OR REPLACE FUNCTION github_repo_json(p github_repos)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'active', p.active, 'region_id', p.region_id,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version,
    'links', (SELECT count(*) FROM github_links l WHERE l.repo_id = p.id))
$$;

CREATE OR REPLACE FUNCTION github_link_json(p github_links)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'repo_id', p.repo_id, 'pr_number', p.pr_number, 'pr_title', p.pr_title,
    'pr_url', p.pr_url, 'state', p.state, 'ci_status', p.ci_status, 'task_id', p.task_id,
    'record_register', p.record_register, 'record_id', p.record_id,
    'first_seen_at', p.first_seen_at, 'last_seen_at', p.last_seen_at)
$$;

-- POST /settings/integrations/github/repos: creates or updates a repository (the webhook secret is stored encrypted;
-- the service encrypts it with the TOTP key before it reaches this door). A repository is a global integration setting.
CREATE OR REPLACE FUNCTION github_repo_save(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text := lower(trim(p_json->>'full_name'));
  v_row github_repos;
  v_has_region boolean := p_json ? 'region_id';
  v_region integer := NULLIF(p_json->>'region_id', '')::integer;
BEGIN
  PERFORM calc_require_reason(p_reason);
  PERFORM calc_require_admin('admin.settings', true);
  IF v_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM regions WHERE id = v_region) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/region_id","code":"invalid","message":"The region does not exist."}]}';
  END IF;
  IF v_name !~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/full_name","code":"invalid","message":"The repository must be owner/name."}]}';
  END IF;
  IF NULLIF(p_json->>'webhook_secret_enc', '') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/webhook_secret","code":"invalid","message":"A webhook secret is required."}]}';
  END IF;
  INSERT INTO github_repos (full_name, webhook_secret_enc, active, region_id, created_by)
  VALUES (v_name, p_json->>'webhook_secret_enc', COALESCE((p_json->>'active')::boolean, true), v_region, app_actor())
  ON CONFLICT (full_name) DO UPDATE
    SET webhook_secret_enc = EXCLUDED.webhook_secret_enc, active = EXCLUDED.active,
        region_id = CASE WHEN v_has_region THEN EXCLUDED.region_id ELSE github_repos.region_id END,
        updated_at = now(), version = github_repos.version + 1
  RETURNING * INTO v_row;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_saved', 'github_repo', v_row.id::text,
    jsonb_build_object('full_name', v_row.full_name, 'active', v_row.active, 'region_id', v_row.region_id), p_reason, app_actor());
  RETURN github_repo_json(v_row);
END;
$$;

-- DELETE /settings/integrations/github/repos/:id: refused while PR links exist (the link history is the audit trail).
CREATE OR REPLACE FUNCTION github_repo_delete(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_repos;
BEGIN
  PERFORM calc_require_reason(p_reason);
  PERFORM calc_require_admin('admin.settings', true);
  SELECT * INTO v_row FROM github_repos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF EXISTS (SELECT 1 FROM github_links WHERE repo_id = p_id) THEN
    RAISE EXCEPTION 'wf:conflict:{"detail":"The repository still has PR links. Remove the links first."}';
  END IF;
  DELETE FROM github_repos WHERE id = p_id;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_deleted', 'github_repo', p_id::text,
    jsonb_build_object('full_name', v_row.full_name), p_reason, app_actor());
  RETURN jsonb_build_object('deleted', true, 'id', p_id);
END;
$$;

-- GET /settings/integrations/github/repos (System Admin): every repository, with its link count. The secret is never returned.
CREATE OR REPLACE FUNCTION github_repos_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'wf:action_forbidden:{"detail":"Only a System Admin reads the GitHub repositories."}';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(github_repo_json(r) ORDER BY r.full_name), '[]'::jsonb) FROM github_repos r);
END;
$$;

-- The webhook path (no session): the row for a repository name, secret included, so the service can verify the HMAC.
-- The table itself is closed to the app role; this door is the only way the secret leaves the database.
CREATE OR REPLACE FUNCTION github_repo_for_full_name(p_full_name text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'full_name', r.full_name, 'active', r.active,
    'webhook_secret_enc', r.webhook_secret_enc)
  FROM github_repos r WHERE r.full_name = lower(trim(p_full_name))
$$;

-- The webhook path: records a delivery id. Returns true only when this delivery was already PROCESSED (a redelivery is ignored).
-- A delivery that was recorded but failed or is unfinished (processed = false) returns false, so GitHub's redelivery is handled
-- again instead of being lost; the dispatch is idempotent, so a repeat only repeats the same writes.
CREATE OR REPLACE FUNCTION github_event_seen(p_delivery_id text, p_repo_id uuid, p_event text, p_action text, p_pr_number integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  -- Door rule: the webhook doors run only as the signed github_inbound job; the API verifies the
  -- delivery signature first and there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed github_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Door rule: the webhook doors run only as the signed github_inbound job; the API verifies the
  -- delivery signature first and there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed github_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO github_events (delivery_id, repo_id, event, action, pr_number)
  VALUES (p_delivery_id, p_repo_id, p_event, p_action, p_pr_number)
  ON CONFLICT (delivery_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN false; END IF;
  RETURN COALESCE((SELECT processed FROM github_events WHERE delivery_id = p_delivery_id), false);
END;
$$;

-- The webhook path: marks a delivery handled, with a note of what happened to it.
CREATE OR REPLACE FUNCTION github_event_mark(p_delivery_id text, p_processed boolean, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Door rule: the webhook doors run only as the signed github_inbound job; the API verifies the
  -- delivery signature first and there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed github_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE github_events SET processed = p_processed, note = p_note WHERE delivery_id = p_delivery_id;
END;
$$;

-- The webhook path: creates or refreshes the link for a PR. A reference that is already stored is never clobbered
-- by a later event that carries none (COALESCE), so a PR edited to drop its reference keeps its link.
CREATE OR REPLACE FUNCTION github_link_upsert(p_json jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_links;
  v_register text := NULLIF(p_json->>'record_register', '');
  v_record_id uuid := NULLIF(p_json->>'record_id', '')::uuid;
  v_task_id uuid := NULLIF(p_json->>'task_id', '')::uuid;
  v_known boolean := true;
  v_repo_region integer;
BEGIN
  -- Door rule: the webhook doors run only as the signed github_inbound job; the API verifies the
  -- delivery signature first and there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed github_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- A reference links only inside the repository's own region (set by a System Admin); a repository with no region links no task
  -- and no record, so a PR on a linked repository cannot attach to a task or record in another region.
  SELECT region_id INTO v_repo_region FROM github_repos WHERE id = (p_json->>'repo_id')::uuid;
  -- A task reference names a task only when it exists; an unknown reference links the PR without the task
  -- (the caller reports it from the saved row). The check lives here, not in the service: the webhook has no
  -- session context, so the service cannot see tasks through row-level security.
  IF v_task_id IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM task_instances WHERE id = v_task_id AND region_id = v_repo_region) INTO v_known;
    IF NOT v_known THEN
      v_task_id := NULL;
    END IF;
  END IF;
  -- A record reference names a register record only when it exists and is current; an unknown
  -- reference links the PR without the record (the caller reports it from the saved row).
  IF v_register IS NOT NULL AND v_record_id IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM register_records WHERE register_key = v_register AND id = v_record_id AND is_current AND region_id = v_repo_region) INTO v_known;
    IF NOT v_known THEN
      v_register := NULL;
      v_record_id := NULL;
    END IF;
  END IF;
  INSERT INTO github_links (repo_id, pr_number, pr_title, pr_url, state, task_id, record_register, record_id)
  VALUES ((p_json->>'repo_id')::uuid, (p_json->>'pr_number')::integer, left(COALESCE(p_json->>'pr_title', ''), 500),
    p_json->>'pr_url', COALESCE(p_json->>'state', 'open'),
    v_task_id, v_register, v_record_id)
  ON CONFLICT (repo_id, pr_number) DO UPDATE
    SET pr_title = left(COALESCE(EXCLUDED.pr_title, github_links.pr_title), 500),
        pr_url = EXCLUDED.pr_url, state = EXCLUDED.state, last_seen_at = now(),
        task_id = COALESCE(EXCLUDED.task_id, github_links.task_id),
        record_register = COALESCE(EXCLUDED.record_register, github_links.record_register),
        record_id = COALESCE(EXCLUDED.record_id, github_links.record_id)
  RETURNING * INTO v_row;
  RETURN github_link_json(v_row);
END;
$$;

-- The webhook path: a CI event updates the status of the links it names. A PR with no link yet is skipped:
-- its pull_request event creates the link when it arrives.
CREATE OR REPLACE FUNCTION github_link_ci(p_repo_id uuid, p_pr_number integer, p_ci_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_links;
BEGIN
  -- Door rule: the webhook doors run only as the signed github_inbound job; the API verifies the
  -- delivery signature first and there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'github_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed github_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_ci_status NOT IN ('pending', 'success', 'failure', 'unknown') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/ci_status","code":"invalid","message":"The CI status is not one of pending, success, failure, unknown."}]}';
  END IF;
  UPDATE github_links SET ci_status = p_ci_status, last_seen_at = now()
  WHERE repo_id = p_repo_id AND pr_number = p_pr_number RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN github_link_json(v_row);
END;
$$;

-- GET /integrations/github/links?task_id=: the PRs linked to a task. The caller must be signed in and see the task: the Site Register
-- view grant covers the task's region (NULL regions = all). A task that does not exist or is out of scope answers not_found.
CREATE OR REPLACE FUNCTION github_links_for_task(p_task_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_region integer; regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'view');
  SELECT t.region_id INTO v_region FROM public.task_instances t WHERE t.id = p_task_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT COALESCE(v_region = ANY (regs), false)) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT COALESCE(jsonb_agg(github_link_json(l) ORDER BY l.last_seen_at DESC), '[]'::jsonb)
          FROM github_links l WHERE l.task_id = p_task_id);
END;
$$;

-- GET /integrations/github/links?register=:&record_id=: the PRs linked to a register record. Same proof: signed in, and the
-- record's region is inside the Site Register view grant.
CREATE OR REPLACE FUNCTION github_links_for_record(p_register text, p_record_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_region integer; regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'view');
  SELECT r.region_id INTO v_region FROM public.register_records r WHERE r.id = p_record_id AND r.register_key = p_register AND r.is_current;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT COALESCE(v_region = ANY (regs), false)) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT COALESCE(jsonb_agg(github_link_json(l) ORDER BY l.last_seen_at DESC), '[]'::jsonb)
          FROM github_links l WHERE l.record_register = p_register AND l.record_id = p_record_id);
END;
$$;

-- The link history survives a data reset: a PR link is the audit trail of what changed a task or a record.
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('github_repos' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''github_repos'', ''github_links'', ''github_events'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.github_repos TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.github_links TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.github_events TO pmis_reset_owner;

ALTER TABLE github_repos OWNER TO pmis_definer;
ALTER TABLE github_links OWNER TO pmis_definer;
ALTER TABLE github_events OWNER TO pmis_definer;
REVOKE ALL ON github_repos FROM PUBLIC;
REVOKE ALL ON github_links FROM PUBLIC;
REVOKE ALL ON github_events FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON github_repos TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON github_links TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON github_events TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['github_repo_json(github_repos)', 'github_link_json(github_links)',
      'github_repo_save(jsonb, text)', 'github_repo_delete(uuid, text)', 'github_repos_json()',
      'github_repo_for_full_name(text)', 'github_event_seen(text, uuid, text, text, integer)',
      'github_event_mark(text, boolean, text)', 'github_link_upsert(jsonb)',
      'github_link_ci(uuid, integer, text)', 'github_links_for_task(uuid)', 'github_links_for_record(text, uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION github_repo_save(jsonb, text), github_repo_delete(uuid, text), github_repos_json(),
      github_repo_for_full_name(text), github_event_seen(text, uuid, text, text, integer),
      github_event_mark(text, boolean, text), github_link_upsert(jsonb),
      github_link_ci(uuid, integer, text), github_links_for_task(uuid), github_links_for_record(text, uuid)
      TO pmis_app;
  END IF;
END $$;
