-- 999990_repo_field_mapping_sync (packages 11/32/52 completion: settings
-- screen, central catalog, Field Mapping, sync): the one repository
-- register (github_repos, 4263 + 999985) gains the admin-entered custom
-- field mapping, conflict policy and sync state; pulled issues/PRs are
-- applied locally onto github_links (the same link rows the webhooks
-- write, FK to the repository, task reference as a real FK) through one
-- audited door, and every link change enqueues exactly one row on the
-- sole automation_event_outbox by trigger. Delivery failures
-- carry attempts/next-retry/dead markers on github_events (the DLQ the
-- admin reads and requeues), never a second queue.
-- Mirror: apps/api/prisma/migrations/999990_repo_field_mapping_sync/migration.sql
-- (byte-identical). Additive, SAFE TO REPEAT.

ALTER TABLE public.github_repos
  ADD COLUMN IF NOT EXISTS field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS conflict_policy text NOT NULL DEFAULT 'manual'
    CHECK (conflict_policy IN ('manual', 'external_wins', 'local_wins')),
  ADD COLUMN IF NOT EXISTS sync_direction text NOT NULL DEFAULT 'inbound'
    CHECK (sync_direction IN ('inbound', 'two_way', 'outbound')),
  ADD COLUMN IF NOT EXISTS last_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_sync_status text
    CHECK (last_sync_status IS NULL OR last_sync_status IN ('ok', 'failed', 'conflict'));
ALTER TABLE public.github_links
  ADD COLUMN IF NOT EXISTS external_state text,
  ADD COLUMN IF NOT EXISTS external_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS mapped jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'applied'
    CHECK (sync_status IN ('applied', 'conflict', 'skipped')),
  ADD COLUMN IF NOT EXISTS conflict jsonb;
-- Issue and pull/merge-request numbers are separate spaces on GitLab and
-- Bitbucket (one space on GitHub): the link identity carries the kind.
ALTER TABLE public.github_links
  ADD COLUMN IF NOT EXISTS external_kind text NOT NULL DEFAULT 'pull_request'
    CHECK (external_kind IN ('pull_request', 'issue'));
DO $$ BEGIN
  ALTER TABLE public.github_links DROP CONSTRAINT IF EXISTS github_links_repo_id_pr_number_key;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'github_links_repo_kind_number_key'
                 AND conrelid = 'public.github_links'::regclass) THEN
    ALTER TABLE public.github_links ADD CONSTRAINT github_links_repo_kind_number_key
      UNIQUE (repo_id, external_kind, pr_number);
  END IF;
END $$;
ALTER TABLE public.github_events
  ADD COLUMN IF NOT EXISTS payload jsonb,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS dead_at timestamptz;

-- The task reference becomes a real FK (history survives a task delete);
-- NOT VALID so pre-existing rows never block the migration, enforced for
-- every new write.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'github_links_task_fk'
                 AND conrelid = 'public.github_links'::regclass) THEN
    ALTER TABLE public.github_links
      ADD CONSTRAINT github_links_task_fk FOREIGN KEY (task_id)
      REFERENCES public.task_instances (id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;
-- Dangling pre-FK references are nulled (the link row and its history stay),
-- then the constraint is validated: a real FK for every row, not only new ones.
UPDATE public.github_links l SET task_id = NULL
 WHERE l.task_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = l.task_id);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'github_links_task_fk'
             AND conrelid = 'public.github_links'::regclass AND NOT convalidated) THEN
    ALTER TABLE public.github_links VALIDATE CONSTRAINT github_links_task_fk;
  END IF;
END $$;

-- github_repo_json carries the mapping/sync surface (never a secret).
CREATE OR REPLACE FUNCTION public.github_repo_json(p public.github_repos)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'full_name', p.full_name,
    'active', p.active, 'region_id', p.region_id, 'has_api_token', p.api_token_enc IS NOT NULL,
    'field_mapping', p.field_mapping, 'conflict_policy', p.conflict_policy,
    'sync_direction', p.sync_direction, 'last_sync_at', p.last_sync_at,
    'last_sync_status', p.last_sync_status,
    'last_test_status', p.last_test_status, 'last_test_at', p.last_test_at,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version,
    'links', (SELECT count(*) FROM public.github_links l WHERE l.repo_id = p.id),
    'conflicts', (SELECT count(*) FROM public.github_links l WHERE l.repo_id = p.id AND l.sync_status = 'conflict'),
    'dead_letters', (SELECT count(*) FROM public.github_events e WHERE e.repo_id = p.id AND e.dead_at IS NOT NULL))
$$;

-- Exact-config fingerprint, extended: the field mapping, conflict policy
-- and sync direction are part of the tested configuration, so changing
-- any of them after a recorded test/ping invalidates that test exactly
-- like rotating a secret does. Canonical form shared with repoFingerprint
-- in repo-providers.ts (mapping as sorted key=value pairs).
CREATE OR REPLACE FUNCTION public.repo_config_fingerprint(
  p_provider text, p_full_name text, p_secret_enc text, p_token_enc text,
  p_field_mapping jsonb, p_conflict_policy text, p_sync_direction text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', coalesce(p_provider, ''),
    lower(coalesce(p_full_name, '')), coalesce(p_secret_enc, ''),
    coalesce(p_token_enc, ''),
    coalesce((SELECT string_agg(key || '=' || value, ',' ORDER BY key)
                FROM jsonb_each_text(coalesce(p_field_mapping, '{}'::jsonb))), ''),
    coalesce(p_conflict_policy, 'manual'),
    coalesce(p_sync_direction, 'inbound')), 'UTF8')), 'hex')
$$;

-- Admin door: stored envelopes plus the effective sync configuration and
-- the recorded test, so the API activation verdict reads the same state
-- the database gate enforces.
CREATE OR REPLACE FUNCTION public.github_repo_by_provider_name(p_provider text, p_full_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('id', r.id, 'active', r.active,
            'webhook_secret_enc', r.webhook_secret_enc,
            'api_token_enc', r.api_token_enc,
            'field_mapping', r.field_mapping,
            'conflict_policy', r.conflict_policy,
            'sync_direction', r.sync_direction,
            'last_test_status', r.last_test_status,
            'last_test_fingerprint', r.last_test_fingerprint)
          FROM public.github_repos r
          WHERE r.provider = p_provider AND r.full_name = lower(trim(p_full_name)));
END;
$$;

-- Recorded Test Connection, checked against the extended fingerprint.
CREATE OR REPLACE FUNCTION public.repo_record_test(p_id uuid, p_fingerprint text, p_ok boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.github_repos;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO v_row FROM public.github_repos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF p_fingerprint IS DISTINCT FROM public.repo_config_fingerprint(
       v_row.provider, v_row.full_name, v_row.webhook_secret_enc, v_row.api_token_enc,
       v_row.field_mapping, v_row.conflict_policy, v_row.sync_direction) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/fingerprint","code":"stale","message":"The repository configuration changed since the test started; run Test Connection again."}]}';
  END IF;
  UPDATE public.github_repos SET last_test_status = CASE WHEN p_ok THEN 'ok' ELSE 'failed' END,
    last_test_at = clock_timestamp(), last_test_fingerprint = p_fingerprint, updated_at = now()
  WHERE id = p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('repo_test_connection', 'github_repo', p_id::text,
    jsonb_build_object('provider', v_row.provider, 'full_name', v_row.full_name,
      'ok', coalesce(p_ok, false), 'fingerprint', p_fingerprint), p_reason, public.app_actor());
  RETURN public.github_repo_json(v_row);
END;
$$;

-- A verified ping records the extended fingerprint of the stored config.
CREATE OR REPLACE FUNCTION public.repo_ping_record(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.github_require_webhook();
  UPDATE public.github_repos SET last_test_status = 'ok', last_test_at = clock_timestamp(),
    last_test_fingerprint = public.repo_config_fingerprint(provider, full_name,
      webhook_secret_enc, api_token_enc, field_mapping, conflict_policy, sync_direction),
    updated_at = now()
  WHERE id = p_id;
END;
$$;

-- Save also stores mapping/policy/direction when the screen sends them;
-- the test-before-activate gate covers mapping/policy/direction changes
-- too, because they are part of the fingerprint.
CREATE OR REPLACE FUNCTION public.github_repo_save(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text := lower(trim(p_json->>'full_name'));
  v_provider text := coalesce(NULLIF(p_json->>'provider', ''), 'github');
  v_active boolean := COALESCE((p_json->>'active')::boolean, false);
  v_row public.github_repos;
  v_old public.github_repos;
  v_has_region boolean := p_json ? 'region_id';
  v_region integer := NULLIF(p_json->>'region_id', '')::integer;
  v_fp text;
  v_mapping jsonb := CASE WHEN jsonb_typeof(p_json->'field_mapping') = 'object'
                          THEN p_json->'field_mapping' ELSE NULL END;
  v_policy text := NULLIF(p_json->>'conflict_policy', '');
  v_direction text := NULLIF(p_json->>'sync_direction', '');
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  IF v_provider NOT IN ('github', 'gitlab', 'bitbucket') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/provider","code":"invalid","message":"github, gitlab or bitbucket."}]}';
  END IF;
  IF v_policy IS NOT NULL AND v_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/conflict_policy","code":"invalid","message":"manual, external_wins or local_wins."}]}';
  END IF;
  IF v_direction IS NOT NULL AND v_direction NOT IN ('inbound', 'two_way', 'outbound') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/sync_direction","code":"invalid","message":"inbound, two_way or outbound."}]}';
  END IF;
  IF v_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.regions WHERE id = v_region) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/region_id","code":"invalid","message":"The region does not exist."}]}';
  END IF;
  IF v_name !~ '^[a-z0-9_.-]+(/[a-z0-9_.-]+)+$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/full_name","code":"invalid","message":"The repository must be owner/name."}]}';
  END IF;
  IF NULLIF(p_json->>'webhook_secret_enc', '') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/webhook_secret","code":"invalid","message":"A webhook secret is required."}]}';
  END IF;
  SELECT * INTO v_old FROM public.github_repos WHERE provider = v_provider AND full_name = v_name FOR UPDATE;
  v_fp := public.repo_config_fingerprint(v_provider, v_name, p_json->>'webhook_secret_enc',
    CASE WHEN p_json ? 'api_token_enc' THEN NULLIF(p_json->>'api_token_enc', '')
         ELSE v_old.api_token_enc END,
    coalesce(v_mapping, v_old.field_mapping, '{}'::jsonb),
    coalesce(v_policy, v_old.conflict_policy, 'manual'),
    coalesce(v_direction, v_old.sync_direction, 'inbound'));
  IF v_active AND (v_old.id IS NULL OR NOT v_old.active
      OR v_old.webhook_secret_enc IS DISTINCT FROM (p_json->>'webhook_secret_enc')
      OR (p_json ? 'api_token_enc' AND v_old.api_token_enc IS DISTINCT FROM NULLIF(p_json->>'api_token_enc', ''))
      OR (v_mapping IS NOT NULL AND v_old.field_mapping IS DISTINCT FROM v_mapping)
      OR (v_policy IS NOT NULL AND v_old.conflict_policy IS DISTINCT FROM v_policy)
      OR (v_direction IS NOT NULL AND v_old.sync_direction IS DISTINCT FROM v_direction)) THEN
    IF v_old.id IS NULL OR coalesce(v_old.last_test_status, '') <> 'ok'
       OR v_old.last_test_fingerprint IS DISTINCT FROM v_fp
       OR coalesce(v_old.last_test_at, '-infinity'::timestamptz) <= now() - interval '24 hours' THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/active","code":"test_connection_required","message":"Save the repository off, run Test Connection (or receive a verified ping), then activate."}]}';
    END IF;
  END IF;
  INSERT INTO public.github_repos (provider, full_name, webhook_secret_enc, api_token_enc, active, region_id,
      field_mapping, conflict_policy, sync_direction, created_by)
  VALUES (v_provider, v_name, p_json->>'webhook_secret_enc', NULLIF(p_json->>'api_token_enc', ''),
          v_active, v_region, coalesce(v_mapping, '{}'::jsonb),
          coalesce(v_policy, 'manual'), coalesce(v_direction, 'inbound'), public.app_actor())
  ON CONFLICT (provider, full_name) DO UPDATE
    SET webhook_secret_enc = EXCLUDED.webhook_secret_enc,
        api_token_enc = CASE WHEN p_json ? 'api_token_enc' THEN EXCLUDED.api_token_enc ELSE public.github_repos.api_token_enc END,
        active = EXCLUDED.active,
        region_id = CASE WHEN v_has_region THEN EXCLUDED.region_id ELSE public.github_repos.region_id END,
        field_mapping = coalesce(v_mapping, public.github_repos.field_mapping),
        conflict_policy = coalesce(v_policy, public.github_repos.conflict_policy),
        sync_direction = coalesce(v_direction, public.github_repos.sync_direction),
        updated_at = now(), version = public.github_repos.version + 1
  RETURNING * INTO v_row;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_saved', 'github_repo', v_row.id::text,
    jsonb_build_object('provider', v_row.provider, 'full_name', v_row.full_name,
      'active', v_row.active, 'region_id', v_row.region_id, 'has_api_token', v_row.api_token_enc IS NOT NULL,
      'conflict_policy', v_row.conflict_policy, 'sync_direction', v_row.sync_direction),
    p_reason, public.app_actor());
  RETURN public.github_repo_json(v_row);
END;
$$;

-- One link change = one pending row on the sole automation_event_outbox.
CREATE OR REPLACE FUNCTION public.repo_link_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.github_links; v_payload jsonb; v_key text;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  r := coalesce(NEW, OLD);
  v_payload := jsonb_build_object('repo_id', r.repo_id, 'pr_number', r.pr_number,
    'external_kind', r.external_kind, 'state', r.state,
    'sync_status', r.sync_status, 'task_id', r.task_id,
    'record_register', r.record_register, 'record_id', r.record_id,
    'deleted', TG_OP = 'DELETE');
  v_key := 'repo-link:' || encode(sha256(convert_to(v_payload::text, 'UTF8')), 'hex');
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, available_at, updated_at)
  VALUES (v_key, 'repo', 'link_changed', v_payload, 'pending', now(), now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = 'pending', subject = EXCLUDED.subject,
        available_at = now(), processed_at = NULL, updated_at = now();
  RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS github_links_outbox_track ON public.github_links;
CREATE TRIGGER github_links_outbox_track
  AFTER INSERT OR UPDATE OR DELETE ON public.github_links
  FOR EACH ROW EXECUTE FUNCTION public.repo_link_outbox_track();

-- Apply one pulled page-set locally: mapped fields land on github_links,
-- disagreements follow the repository conflict policy (manual keeps a
-- visible conflict row, never a silent overwrite), the whole sync is one
-- audited transaction and its delivery id dedupes a repeated sync.
CREATE OR REPLACE FUNCTION public.repo_sync_apply(p_id uuid, p_items jsonb, p_delivery_id text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_repo public.github_repos; v_item jsonb; v_mapped jsonb; v_num integer;
  v_old public.github_links; v_applied integer := 0; v_conflicts integer := 0; v_skipped integer := 0;
  v_state text; v_title text; v_ext_at timestamptz; v_decision text; v_ci text; v_kind text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO v_repo FROM public.github_repos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF NOT v_repo.active THEN
    RAISE EXCEPTION 'wf:conflict:{"detail":"The repository is not active."}';
  END IF;
  IF EXISTS (SELECT 1 FROM public.github_events WHERE delivery_id = left(p_delivery_id, 500) AND processed) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'applied', 0, 'conflicts', 0, 'skipped', 0);
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    v_mapped := coalesce(v_item->'mapped', '{}'::jsonb);
    v_kind := CASE WHEN v_item->>'kind' = 'pull_request' THEN 'pull_request' ELSE 'issue' END;
    v_num := CASE WHEN coalesce(v_mapped->>'external_id', '') ~ '^[0-9]+$'
                  THEN (v_mapped->>'external_id')::integer END;
    IF v_num IS NULL OR v_num <= 0 THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
    v_title := left(coalesce(v_mapped->>'title', ''), 1000);
    v_state := CASE lower(coalesce(v_mapped->>'state', 'open'))
                 WHEN 'closed' THEN 'closed' WHEN 'merged' THEN 'merged'
                 WHEN 'declined' THEN 'closed' WHEN 'superseded' THEN 'closed'
                 ELSE 'open' END;
    v_ci := CASE WHEN lower(coalesce(v_mapped->>'ci_status', '')) IN ('pending', 'success', 'failure')
                 THEN lower(v_mapped->>'ci_status') ELSE NULL END;
    BEGIN v_ext_at := NULLIF(v_mapped->>'updated_at', '')::timestamptz;
    EXCEPTION WHEN others THEN v_ext_at := NULL; END;
    SELECT * INTO v_old FROM public.github_links WHERE repo_id = p_id AND external_kind = v_kind AND pr_number = v_num FOR UPDATE;
    IF v_old.id IS NULL THEN
      INSERT INTO public.github_links (repo_id, pr_number, external_kind, pr_title, pr_url, state, ci_status,
          external_state, external_updated_at, mapped, sync_status)
      VALUES (p_id, v_num, v_kind, v_title,
          CASE v_repo.provider
               WHEN 'github' THEN 'https://github.com/' || v_repo.full_name
                    || CASE WHEN v_kind = 'pull_request' THEN '/pull/' ELSE '/issues/' END || v_num
               WHEN 'gitlab' THEN 'https://gitlab.com/' || v_repo.full_name || '/-/'
                    || CASE WHEN v_kind = 'pull_request' THEN 'merge_requests/' ELSE 'issues/' END || v_num
               ELSE 'https://bitbucket.org/' || v_repo.full_name
                    || CASE WHEN v_kind = 'pull_request' THEN '/pull-requests/' ELSE '/issues/' END || v_num END,
          v_state, coalesce(v_ci, 'unknown'), v_mapped->>'state', v_ext_at, v_mapped, 'applied');
      v_applied := v_applied + 1;
    ELSE
      v_decision := CASE
        WHEN v_item->>'decision' IN ('apply', 'skip', 'conflict') THEN v_item->>'decision'
        WHEN v_old.pr_title = v_title AND v_old.state = v_state THEN 'apply'
        WHEN v_ext_at IS NOT NULL AND (v_old.external_updated_at IS NULL OR v_ext_at > v_old.external_updated_at) THEN 'apply'
        WHEN v_repo.conflict_policy = 'external_wins' THEN 'apply'
        WHEN v_repo.conflict_policy = 'local_wins' THEN 'skip'
        ELSE 'conflict' END;
      IF v_decision = 'apply' THEN
        UPDATE public.github_links SET pr_title = v_title, state = v_state,
          ci_status = coalesce(v_ci, ci_status),
          external_state = v_mapped->>'state', external_updated_at = coalesce(v_ext_at, external_updated_at),
          mapped = v_mapped, sync_status = 'applied', conflict = NULL, last_seen_at = now()
        WHERE id = v_old.id;
        v_applied := v_applied + 1;
      ELSIF v_decision = 'skip' THEN
        UPDATE public.github_links SET sync_status = 'skipped', last_seen_at = now() WHERE id = v_old.id;
        v_skipped := v_skipped + 1;
      ELSE
        UPDATE public.github_links SET sync_status = 'conflict', last_seen_at = now(),
          conflict = jsonb_build_object('local_title', v_old.pr_title, 'local_state', v_old.state,
            'external_title', v_title, 'external_state', v_state,
            'external_updated_at', v_ext_at, 'mapped', v_mapped)
        WHERE id = v_old.id;
        v_conflicts := v_conflicts + 1;
      END IF;
    END IF;
  END LOOP;
  INSERT INTO public.github_events (delivery_id, repo_id, event, action, processed, note)
  VALUES (left(p_delivery_id, 500), p_id, 'sync', v_repo.provider, true,
          format('sync applied %s conflict %s skipped %s', v_applied, v_conflicts, v_skipped))
  ON CONFLICT (delivery_id) DO UPDATE SET processed = true, note = EXCLUDED.note, dead_at = NULL;
  UPDATE public.github_repos SET last_sync_at = now(),
    last_sync_status = CASE WHEN v_conflicts > 0 THEN 'conflict' ELSE 'ok' END, updated_at = now()
  WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('repo_sync_applied', 'github_repo', p_id::text,
    jsonb_build_object('provider', v_repo.provider, 'full_name', v_repo.full_name,
      'applied', v_applied, 'conflicts', v_conflicts, 'skipped', v_skipped),
    p_reason, public.app_actor());
  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'applied', v_applied,
    'conflicts', v_conflicts, 'skipped', v_skipped);
END;
$$;

-- Delivery outcomes with retry/DLQ markers (comment/release/pull/sync).
CREATE OR REPLACE FUNCTION public.repo_delivery_record(p_id uuid, p_delivery_id text, p_event text, p_note text, p_processed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_attempts integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.github_repos WHERE id = p_id) THEN
    RAISE EXCEPTION 'wf:not_found:{}';
  END IF;
  INSERT INTO public.github_events (delivery_id, repo_id, event, action, processed, note, attempts,
      next_retry_at, dead_at)
  VALUES (left(p_delivery_id, 500), p_id, left(p_event, 100), NULL, coalesce(p_processed, false),
          left(p_note, 1000), CASE WHEN coalesce(p_processed, false) THEN 0 ELSE 1 END,
          CASE WHEN coalesce(p_processed, false) THEN NULL ELSE now() + interval '5 minutes' END, NULL)
  ON CONFLICT (delivery_id) DO UPDATE SET processed = EXCLUDED.processed, note = EXCLUDED.note,
    attempts = CASE WHEN EXCLUDED.processed THEN public.github_events.attempts
                    ELSE public.github_events.attempts + 1 END,
    next_retry_at = CASE WHEN EXCLUDED.processed THEN NULL
                         ELSE now() + make_interval(mins => least(60, 5 * (public.github_events.attempts + 1))) END,
    dead_at = CASE WHEN EXCLUDED.processed THEN NULL
                   WHEN public.github_events.attempts + 1 >= 3 THEN now() ELSE public.github_events.dead_at END
  RETURNING attempts INTO v_attempts;
  RETURN jsonb_build_object('recorded', true, 'delivery_id', left(p_delivery_id, 500),
    'attempts', v_attempts,
    'dead', EXISTS (SELECT 1 FROM public.github_events
                    WHERE delivery_id = left(p_delivery_id, 500) AND dead_at IS NOT NULL));
END;
$$;

-- The admin DLQ read + requeue for one repository (audited, reasoned).
CREATE OR REPLACE FUNCTION public.repo_dead_letters(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('delivery_id', e.delivery_id, 'event', e.event,
      'note', e.note, 'attempts', e.attempts, 'next_retry_at', e.next_retry_at,
      'dead_at', e.dead_at, 'received_at', e.received_at) ORDER BY e.received_at DESC)
    FROM public.github_events e
    WHERE e.repo_id = p_id AND NOT e.processed AND (e.dead_at IS NOT NULL OR e.attempts > 0)), '[]'::jsonb);
END;
$$;
CREATE OR REPLACE FUNCTION public.repo_dead_letter_requeue(p_id uuid, p_delivery_id text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_event text; v_payload jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.github_events SET attempts = 0, dead_at = NULL, next_retry_at = now()
  WHERE repo_id = p_id AND delivery_id = left(p_delivery_id, 500) AND NOT processed
  RETURNING event, payload INTO v_event, v_payload;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('repo_dead_letter_requeued', 'github_repo', p_id::text,
    jsonb_build_object('delivery_id', left(p_delivery_id, 500)), p_reason, public.app_actor());
  RETURN jsonb_build_object('requeued', true, 'delivery_id', left(p_delivery_id, 500),
    'event', v_event, 'payload', coalesce(v_payload, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.github_repo_for_test(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('id', r.id, 'provider', r.provider, 'full_name', r.full_name,
            'active', r.active, 'api_token_enc', r.api_token_enc,
            'webhook_secret_enc', r.webhook_secret_enc,
            'field_mapping', r.field_mapping, 'conflict_policy', r.conflict_policy,
            'sync_direction', r.sync_direction)
          FROM public.github_repos r WHERE r.id = p_id);
END;
$$;

-- Delivery outcome with its replay payload, and the dedupe pre-check.
CREATE OR REPLACE FUNCTION public.repo_delivery_record_payload(p_id uuid, p_delivery_id text,
  p_event text, p_note text, p_processed boolean, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  v := public.repo_delivery_record(p_id, p_delivery_id, p_event, p_note, p_processed);
  UPDATE public.github_events SET payload = coalesce(p_payload, payload)
   WHERE delivery_id = left(p_delivery_id, 500) AND repo_id = p_id;
  RETURN v;
END;
$$;
CREATE OR REPLACE FUNCTION public.repo_delivery_done(p_id uuid, p_delivery_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN EXISTS (SELECT 1 FROM public.github_events
                 WHERE repo_id = p_id AND delivery_id = left(p_delivery_id, 500) AND processed);
END;
$$;

-- Kind-aware link upsert/CI (4263/9398 bodies + external_kind identity).
CREATE OR REPLACE FUNCTION public.github_link_upsert(p_json jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row public.github_links;
  v_register text := NULLIF(p_json->>'record_register', '');
  v_record_id uuid := NULLIF(p_json->>'record_id', '')::uuid;
  v_task_id uuid := NULLIF(p_json->>'task_id', '')::uuid;
  v_kind text := CASE WHEN p_json->>'external_kind' = 'issue' THEN 'issue' ELSE 'pull_request' END;
  v_known boolean := true;
  v_repo_region integer;
BEGIN
  PERFORM public.github_require_webhook();
  SELECT region_id INTO v_repo_region FROM public.github_repos WHERE id = (p_json->>'repo_id')::uuid;
  IF v_task_id IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.task_instances WHERE id = v_task_id AND region_id = v_repo_region) INTO v_known;
    IF NOT v_known THEN v_task_id := NULL; END IF;
  END IF;
  IF v_register IS NOT NULL AND v_record_id IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.register_records WHERE register_key = v_register AND id = v_record_id AND is_current AND region_id = v_repo_region) INTO v_known;
    IF NOT v_known THEN v_register := NULL; v_record_id := NULL; END IF;
  END IF;
  INSERT INTO public.github_links (repo_id, pr_number, external_kind, pr_title, pr_url, state, task_id, record_register, record_id)
  VALUES ((p_json->>'repo_id')::uuid, (p_json->>'pr_number')::integer, v_kind,
    left(COALESCE(p_json->>'pr_title', ''), 500), p_json->>'pr_url',
    COALESCE(p_json->>'state', 'open'), v_task_id, v_register, v_record_id)
  ON CONFLICT (repo_id, external_kind, pr_number) DO UPDATE
    SET pr_title = left(COALESCE(EXCLUDED.pr_title, public.github_links.pr_title), 500),
        pr_url = EXCLUDED.pr_url, state = EXCLUDED.state, last_seen_at = now(),
        task_id = COALESCE(EXCLUDED.task_id, public.github_links.task_id),
        record_register = COALESCE(EXCLUDED.record_register, public.github_links.record_register),
        record_id = COALESCE(EXCLUDED.record_id, public.github_links.record_id)
  RETURNING * INTO v_row;
  RETURN public.github_link_json(v_row);
END;
$$;
CREATE OR REPLACE FUNCTION public.github_link_ci(p_repo_id uuid, p_pr_number integer, p_ci_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.github_links;
BEGIN
  PERFORM public.github_require_webhook();
  IF p_ci_status NOT IN ('pending', 'success', 'failure', 'unknown') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/ci_status","code":"invalid","message":"The CI status is not one of pending, success, failure, unknown."}]}';
  END IF;
  UPDATE public.github_links SET ci_status = p_ci_status, last_seen_at = now()
  WHERE repo_id = p_repo_id AND external_kind = 'pull_request' AND pr_number = p_pr_number
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.github_link_json(v_row);
END;
$$;

-- Point 9 surfaces (Report Center + Mobile + Web links): the link JSON now
-- carries the provider identity and sync state every surface renders, and
-- the Report Center reads through one admin-gated definer door (the tables
-- stay FORCE RLS with no policy; no secret material is ever returned).
CREATE OR REPLACE FUNCTION public.github_link_json(p public.github_links)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'repo_id', p.repo_id,
    'provider', (SELECT r.provider FROM public.github_repos r WHERE r.id = p.repo_id),
    'repo_full_name', (SELECT r.full_name FROM public.github_repos r WHERE r.id = p.repo_id),
    'external_kind', p.external_kind, 'pr_number', p.pr_number, 'pr_title', p.pr_title,
    'pr_url', p.pr_url, 'state', p.state, 'ci_status', p.ci_status,
    'external_state', p.external_state, 'sync_status', p.sync_status,
    'task_id', p.task_id, 'record_register', p.record_register, 'record_id', p.record_id,
    'first_seen_at', p.first_seen_at, 'last_seen_at', p.last_seen_at)
$$;

CREATE OR REPLACE FUNCTION public.repo_links_report(
  p_region integer, p_from date, p_to date, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'wf:action_forbidden:{"detail":"Only a System Admin reads the repository links report."}';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(row_to_json(x) ORDER BY x.last_seen_at DESC), '[]'::jsonb)
    FROM (SELECT r.provider, r.full_name AS repo_full_name, l.external_kind,
            l.pr_number, l.pr_title, l.pr_url, l.state, l.ci_status,
            l.sync_status, r.region_id, l.last_seen_at
          FROM public.github_links l
          JOIN public.github_repos r ON r.id = l.repo_id
          WHERE (p_region IS NULL OR r.region_id = p_region)
            AND (p_from IS NULL OR l.last_seen_at::date >= p_from)
            AND (p_to IS NULL OR l.last_seen_at::date <= p_to)
          ORDER BY l.last_seen_at DESC
          LIMIT LEAST(GREATEST(COALESCE(p_limit, 5001), 1), 5001)) x);
END;
$$;

-- Admin door: the current local link rows of one repository, so the API
-- conflict decision (repoSyncDecision) reads the same local state
-- repo_sync_apply then writes. No secret material.
CREATE OR REPLACE FUNCTION public.repo_links_for_sync(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'external_kind', l.external_kind, 'pr_number', l.pr_number,
      'pr_title', l.pr_title, 'state', l.state,
      'external_updated_at', l.external_updated_at) ORDER BY l.pr_number)
    FROM public.github_links l WHERE l.repo_id = p_id), '[]'::jsonb);
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['github_repo_json(github_repos)', 'github_repo_save(jsonb,text)',
      'repo_config_fingerprint(text,text,text,text,jsonb,text,text)',
      'github_repo_by_provider_name(text,text)', 'repo_record_test(uuid,text,boolean,text)',
      'repo_ping_record(uuid)', 'repo_links_for_sync(uuid)',
      'repo_link_outbox_track()', 'repo_sync_apply(uuid,jsonb,text,text)',
      'repo_delivery_record(uuid,text,text,text,boolean)', 'repo_dead_letters(uuid)',
      'repo_dead_letter_requeue(uuid,text,text)', 'github_repo_for_test(uuid)',
      'repo_delivery_record_payload(uuid,text,text,text,boolean,jsonb)',
      'repo_delivery_done(uuid,text)', 'github_link_upsert(jsonb)',
      'github_link_ci(uuid,integer,text)', 'github_link_json(github_links)',
      'repo_links_report(integer,date,date,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
