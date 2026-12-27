-- 9637_storage_driver_settings (settings-completeness audit P15 gap #13): the file storage driver (ADR 0008 amendment 3).
-- Mirror: db/sql/9637_storage_driver_settings.sql (kept byte-identical).
--
-- The driver is install-time-only, by decision, not by omission. The storage client is built once from the environment
-- at start-up, the objects already stored stay in the old store, and the keys live only in the environment — so no
-- endpoint here flips the driver at runtime, and no keys are ever accepted, stored or returned. What this migration
-- adds is (a) the live status the API reads from the start-up environment (no table: GET /settings/storage-driver
-- reads APP_CONFIG) and (b) validated change requests for the installer, modelled on 0873/9402: an admin asks for a
-- target (local, or S3 with endpoint + bucket; region and local directory where they apply), the installer sets the
-- environment, mirrors the store (`mc mirror`), restarts, and a System Admin other than the requester marks the
-- request applied. At most one request waits at a time; a pending request is withdrawn first. Every step is audited.
-- The target rules are the start-up guard's own (config.ts storageDriverProblems): an S3 target needs its endpoint
-- and bucket, both or neither, never half; a local target takes no S3 fields. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS storage_driver_change_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_driver text NOT NULL CHECK (requested_driver IN ('local', 's3')),
  endpoint         text CHECK (endpoint IS NULL OR (char_length(endpoint) BETWEEN 1 AND 500)),
  bucket           text CHECK (bucket IS NULL OR (char_length(bucket) BETWEEN 3 AND 63)),
  region           text CHECK (region IS NULL OR (char_length(region) BETWEEN 1 AND 32)),
  local_dir        text CHECK (local_dir IS NULL OR (char_length(local_dir) BETWEEN 1 AND 500)),
  reason           text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 1000),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'withdrawn')),
  requested_by     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at       timestamptz,
  decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  applied_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  applied_at       timestamptz,
  row_version      integer NOT NULL DEFAULT 1,
  CONSTRAINT storage_driver_change_requests_s3_pair CHECK ((requested_driver <> 's3') OR (endpoint IS NOT NULL AND bucket IS NOT NULL)),
  CONSTRAINT storage_driver_change_requests_local_pair CHECK ((requested_driver <> 'local') OR (endpoint IS NULL AND bucket IS NULL AND region IS NULL)),
  CONSTRAINT storage_driver_change_requests_pending_pair CHECK ((status = 'pending') = (decided_at IS NULL AND applied_at IS NULL)),
  CONSTRAINT storage_driver_change_requests_applied_pair CHECK ((status = 'applied') = (applied_at IS NOT NULL)),
  CONSTRAINT storage_driver_change_requests_withdrawn_pair CHECK ((status = 'withdrawn') = (decided_at IS NOT NULL AND applied_at IS NULL))
);
CREATE INDEX IF NOT EXISTS storage_driver_change_requests_status ON storage_driver_change_requests (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS storage_driver_change_requests_one_pending ON storage_driver_change_requests (status) WHERE status = 'pending';
ALTER TABLE storage_driver_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_driver_change_requests FORCE ROW LEVEL SECURITY;   -- generalised FORCE rule (point 50)   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON storage_driver_change_requests TO pmis_definer;

-- The target rules, in the database's own words, so a bug in the API cannot file a half-set target.
CREATE OR REPLACE FUNCTION public.storage_driver_target_problems(p_driver text, p_endpoint text, p_bucket text, p_region text, p_local_dir text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY(
    SELECT p FROM (VALUES
      (CASE WHEN p_driver IS NULL OR p_driver NOT IN ('local', 's3') THEN '/driver' END),
      (CASE WHEN p_driver = 's3' AND p_endpoint IS NULL AND p_bucket IS NULL THEN '/endpoint' END),
      (CASE WHEN p_driver = 's3' AND p_endpoint IS NULL AND p_bucket IS NOT NULL THEN '/endpoint' END),
      (CASE WHEN p_driver = 's3' AND p_endpoint IS NOT NULL AND p_endpoint !~ '^https?://[^/[:space:]]+$' THEN '/endpoint' END),
      (CASE WHEN p_driver = 's3' AND p_bucket IS NULL AND p_endpoint IS NOT NULL THEN '/bucket' END),
      (CASE WHEN p_driver = 's3' AND p_bucket IS NOT NULL AND (p_bucket !~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' OR p_bucket LIKE '%..%') THEN '/bucket' END),
      (CASE WHEN p_driver = 's3' AND p_region IS NOT NULL AND p_region !~ '^[a-z]{2}-[a-z]+-[0-9]+$' THEN '/region' END),
      (CASE WHEN p_driver = 's3' AND p_local_dir IS NOT NULL THEN '/local_dir' END),
      (CASE WHEN p_driver = 'local' AND p_endpoint IS NOT NULL THEN '/endpoint' END),
      (CASE WHEN p_driver = 'local' AND p_bucket IS NOT NULL THEN '/bucket' END),
      (CASE WHEN p_driver = 'local' AND p_region IS NOT NULL THEN '/region' END),
      (CASE WHEN p_driver = 'local' AND p_local_dir IS NOT NULL AND p_local_dir ~ '[\x01-\x1F\x7F]' THEN '/local_dir' END)
    ) AS t(p) WHERE p IS NOT NULL)
$$;

-- The requests, newest first, with the requester, the decider and the applier named. p_status: pending, applied,
-- withdrawn or null for all. admin.settings view.
CREATE OR REPLACE FUNCTION public.storage_driver_requests_json(p_status text)
RETURNS TABLE (id uuid, requested_driver text, endpoint text, bucket text, region text, local_dir text, reason text,
               status text, created_at timestamptz, requested_by uuid, requester_name text,
               decided_by uuid, decider_name text, decided_at timestamptz, decision_reason text,
               applied_by uuid, applier_name text, applied_at timestamptz, row_version integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'storage driver requests: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'applied', 'withdrawn') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'pending, applied or withdrawn.'))));
  END IF;
  RETURN QUERY
  SELECT r.id, r.requested_driver, r.endpoint, r.bucket, r.region, r.local_dir, r.reason,
         r.status, r.created_at, r.requested_by, ru.display_name,
         r.decided_by, du.display_name, r.decided_at, r.decision_reason,
         r.applied_by, au.display_name, r.applied_at, r.row_version
  FROM public.storage_driver_change_requests r
  JOIN public.users ru ON ru.id = r.requested_by
  LEFT JOIN public.users du ON du.id = r.decided_by
  LEFT JOIN public.users au ON au.id = r.applied_by
  WHERE p_status IS NULL OR r.status = p_status
  ORDER BY r.created_at DESC, r.id LIMIT 200;
END $$;

-- The caller asks the installer for a target. One pending request at a time (a second call is refused until the
-- pending one is withdrawn or applied). The System Admins are told, as for the marketplace requests of 9402.
CREATE OR REPLACE FUNCTION public.me_storage_driver_request(p_driver text, p_endpoint text, p_bucket text, p_region text, p_local_dir text, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), ''); rid uuid; adm uuid;
        ep text := nullif(btrim(coalesce(p_endpoint, '')), ''); bk text := nullif(btrim(coalesce(p_bucket, '')), '');
        rg text := nullif(btrim(coalesce(p_region, '')), ''); ld text := nullif(btrim(coalesce(p_local_dir, '')), '');
        probs text[];
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status <> 'active' THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'storage driver requests: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  probs := public.storage_driver_target_problems(p_driver, ep, bk, rg, ld);
  IF coalesce(cardinality(probs), 0) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', (
      SELECT jsonb_agg(jsonb_build_object('path', p, 'code', 'invalid',
        'message', CASE p
          WHEN '/driver' THEN 'driver must be local or s3.'
          WHEN '/endpoint' THEN 'An S3 target needs an endpoint and a bucket (both or neither); an endpoint does not apply to local storage.'
          WHEN '/bucket' THEN 'An S3 target needs a bucket of 3 to 63 lower-case letters, digits, dots and hyphens; a bucket does not apply to local storage.'
          WHEN '/region' THEN 'region must look like us-east-1; a region does not apply to local storage.'
          WHEN '/local_dir' THEN 'local_dir does not apply to S3 storage.'
          ELSE 'Not a valid storage target.' END)) FROM unnest(probs) AS p)));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.storage_driver_request', 0));
  IF EXISTS (SELECT 1 FROM public.storage_driver_change_requests WHERE status = 'pending') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/driver', 'code', 'invalid', 'message', 'Another storage change is already waiting for the installer. Withdraw it first.'))));
  END IF;
  INSERT INTO public.storage_driver_change_requests (requested_driver, endpoint, bucket, region, local_dir, reason, requested_by)
  VALUES (p_driver, ep, bk, rg, ld, why, uid) RETURNING id INTO rid;
  FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id <> uid ORDER BY x.id LOOP
    PERFORM public.notify_emit(ARRAY[adm], 'assignment_request', left('Storage driver: ' || p_driver || ' requested', 200),
      left(u.display_name || ' asks to switch file storage to ' || p_driver || E'.\n' || why, 2000), '/admin/settings/documents/storage');
  END LOOP;
  PERFORM public.log_audit_write('storage_driver_requested', 'storage_driver_change_request', rid::text, NULL,
    jsonb_build_object('requested_driver', p_driver, 'endpoint', ep, 'bucket', bk, 'region', rg, 'local_dir', ld), why);
  RETURN rid;
END $$;

-- The caller withdraws a pending request: the requester, or a System Admin.
CREATE OR REPLACE FUNCTION public.me_storage_driver_request_withdraw(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); r public.storage_driver_change_requests%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.storage_driver_change_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF r.requested_by <> uid AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'only the requester or a System Admin withdraws' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending request can be withdrawn.')); END IF;
  IF why IS NOT NULL AND char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of at most 1000 characters.'))));
  END IF;
  UPDATE public.storage_driver_change_requests SET status = 'withdrawn', decided_by = uid, decided_at = now(), decision_reason = why, row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('storage_driver_withdrawn', 'storage_driver_change_request', p_id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'withdrawn'), why);
END $$;

-- Records that the installer applied a pending request (System Admin only; the requester may not mark an own request
-- applied). This records the install step; it never flips the driver — the running API keeps the driver it started
-- with until the installer restarts it on the new environment.
CREATE OR REPLACE FUNCTION public.admin_storage_driver_request_mark_applied(p_id uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.storage_driver_change_requests%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'storage driver requests: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO r FROM public.storage_driver_change_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending request can be marked applied.')); END IF;
  IF r.requested_by = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not mark an own request applied.')); END IF;
  UPDATE public.storage_driver_change_requests SET status = 'applied', applied_by = a, applied_at = now(), decision_reason = why, row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.notify_emit(ARRAY[r.requested_by], 'assignment_request', left('Storage driver: request applied', 200),
    left('Your request to switch file storage to ' || r.requested_driver || ' was applied by the installer.', 2000), '/admin/settings/documents/storage');
  PERFORM public.log_audit_write('storage_driver_applied', 'storage_driver_change_request', p_id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'applied', 'requested_driver', r.requested_driver), why);
  RETURN jsonb_build_object('id', p_id, 'status', 'applied', 'row_version', r.row_version + 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['storage_driver_target_problems(text,text,text,text,text)', 'storage_driver_requests_json(text)',
                           'me_storage_driver_request(text,text,text,text,text,text)', 'me_storage_driver_request_withdraw(uuid,text)',
                           'admin_storage_driver_request_mark_applied(uuid,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    -- storage_driver_target_problems is an internal step of the request door, never an app call (audit 2026-12-08 pattern of 9402).
    IF f <> 'storage_driver_target_problems(text,text,text,text,text)' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): change requests are decision records tied to users (who are deactivated, never deleted), so KEEP, next to marketplace_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''storage_driver_change_requests''' IN def) = 0 THEN
    IF position('''marketplace_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: marketplace_requests anchor was not found'; END IF;
    def := replace(def, '''marketplace_requests''', '''marketplace_requests'', ''storage_driver_change_requests''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.storage_driver_change_requests TO pmis_reset_owner;

-- Engine F (10920): one decision record. Guarded so this carrier also applies before 10920 merges;
-- merge order is 10920 first, then this carrier attaches its area trigger.
DO $$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('storage_driver');
  END IF;
END $$;
