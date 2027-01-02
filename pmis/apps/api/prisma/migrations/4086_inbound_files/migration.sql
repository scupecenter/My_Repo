-- 4086_inbound_files (links review gap 12, attachments): additive. Mirror: apps/api/prisma/migrations/4086_inbound_files/migration.sql (byte-identical).
-- A signed inbound push cannot carry files (the JSON body is capped at 100 kb), so a source's system sends each file in a second signed request to
-- POST /inbound/:code/files that names the ACCEPTED push it belongs to. The file is HELD here (never in the Document Library, never on a record). A system
-- administrator then attaches it to a document slot of the record (through the normal upload path, under their own rights: size, format and holder checks
-- apply) or discards it. Held files that nobody decides are purged after 30 days. Limits: 5 files and 20 MB per push, 8 MB per file, 500 files per source per day.
CREATE TABLE IF NOT EXISTS inbound_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES inbound_sources (id),
  request_id uuid NOT NULL REFERENCES inbound_requests (id),
  record_id uuid NOT NULL,
  register_key text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  data bytea,
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'attached', 'discarded', 'purged')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  slot_id uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS inbound_files_dup_uq ON inbound_files (request_id, sha256);
CREATE INDEX IF NOT EXISTS inbound_files_source_idx ON inbound_files (source_id, created_at DESC);
REVOKE ALL ON inbound_files FROM PUBLIC;

-- Row security forced, one definer-only policy (the standard of 9178): only the door-owner roles reach the rows; pmis_app sees and writes none.
ALTER TABLE inbound_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbound_files FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON inbound_files;
CREATE POLICY rls_definer ON inbound_files TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);


-- Audit on #2142: inbound_store_file and inbound_files_purge are SECURITY DEFINER writers granted to the application role (the receiver is
-- public and the purge runs from the retry timer), and the HMAC/key proof lived only in the Node layer. SQL running as the application role could
-- hold a file against any accepted push, or purge every held file, without the signature ever being verified. The gate is the signed job context
-- of 0069: the API opens job_name 'inbound_receive' only after the key, timestamp and HMAC are verified (inbound.service.ts inJob, which also
-- wraps the purge); the application role cannot mint that context itself. REVOKE EXECUTE is not possible: the public receiver and the timer run
-- as the application role.
CREATE OR REPLACE FUNCTION inbound_require_files() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN
    RAISE EXCEPTION 'inbound files: a verified inbound_receive job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION inbound_require_files() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION inbound_require_files() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION inbound_require_files() TO pmis_definer;
END $$;

-- Receiver door (no user). The signature was checked by the API. Returns {http, status, reason, file_id}.
CREATE OR REPLACE FUNCTION inbound_store_file(p_source uuid, p_request_nonce text, p_name text, p_sha text, p_data bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; fid uuid; nm text := btrim(coalesce(p_name, ''));
BEGIN
  PERFORM public.inbound_require_files();
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source AND enabled AND archived_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('http', 403, 'status', 'rejected', 'reason', 'source_off'); END IF;
  IF p_data IS NULL OR octet_length(p_data) < 1 OR octet_length(p_data) > 8388608 THEN RETURN jsonb_build_object('http', 413, 'status', 'rejected', 'reason', 'file_size'); END IF;
  IF nm !~ '^[^/\\\x01-\x1f]{1,120}$' OR nm ~ '^[.]+$' THEN RETURN jsonb_build_object('http', 422, 'status', 'rejected', 'reason', 'bad_name'); END IF;
  IF p_sha IS NULL OR p_sha !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('http', 422, 'status', 'rejected', 'reason', 'bad_hash'); END IF;
  SELECT * INTO r FROM public.inbound_requests WHERE source_id = p_source AND nonce = p_request_nonce AND status = 'accepted' AND record_id IS NOT NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('http', 404, 'status', 'rejected', 'reason', 'unknown_push'); END IF;
  IF r.received_at < now() - interval '1 day' THEN RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'push_too_old'); END IF;
  IF (SELECT count(*) FROM public.inbound_files f WHERE f.request_id = r.id) >= 5 THEN RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'too_many_files'); END IF;
  IF (SELECT coalesce(sum(f.size_bytes), 0) FROM public.inbound_files f WHERE f.request_id = r.id) + octet_length(p_data) > 20971520 THEN RETURN jsonb_build_object('http', 413, 'status', 'rejected', 'reason', 'push_size'); END IF;
  IF (SELECT count(*) FROM public.inbound_files f WHERE f.source_id = p_source AND f.created_at >= date_trunc('day', now())) >= 500 THEN RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'daily_cap'); END IF;
  IF EXISTS (SELECT 1 FROM public.inbound_files f WHERE f.request_id = r.id AND f.sha256 = p_sha) THEN RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'duplicate'); END IF;
  INSERT INTO public.inbound_files (source_id, request_id, record_id, register_key, name, size_bytes, sha256, data)
  VALUES (p_source, r.id, r.record_id, s.register_key, nm, octet_length(p_data), p_sha, p_data) RETURNING id INTO fid;
  RETURN jsonb_build_object('http', 202, 'status', 'held', 'file_id', fid);
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_files(p_source uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb) FROM (
    SELECT f.id, f.request_id, f.record_id, f.register_key, f.name, f.size_bytes, f.sha256, f.status, f.created_at, f.decided_at, f.decision_reason, f.slot_id
      FROM public.inbound_files f WHERE f.source_id = p_source ORDER BY f.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q);
END $$;

-- The held file for the API to attach: its bytes and where it belongs. Only a held file.
CREATE OR REPLACE FUNCTION admin_inbound_file_data(p_id uuid) RETURNS TABLE (name text, register_key text, record_id uuid, data bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN QUERY SELECT f.name, f.register_key, f.record_id, f.data FROM public.inbound_files f WHERE f.id = p_id AND f.status = 'held' AND f.data IS NOT NULL;
END $$;

-- Closes a held file: attached (after the API stored it in the slot) or discarded. The bytes are dropped either way.
CREATE OR REPLACE FUNCTION admin_inbound_file_decide(p_id uuid, p_status text, p_slot uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f public.inbound_files%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason of at least 3 characters.'))); END IF;
  IF p_status IS NULL OR p_status NOT IN ('attached', 'discarded') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'attached or discarded.'))); END IF;
  SELECT * INTO f FROM public.inbound_files WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF f.status <> 'held' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.inbound_files SET status = p_status, data = NULL, decided_by = public.app_actor(), decided_at = now(), decision_reason = btrim(p_reason),
    slot_id = CASE WHEN p_status = 'attached' THEN p_slot END WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_file_' || p_status, 'inbound_file', p_id::text, NULL, jsonb_build_object('record_id', f.record_id, 'name', f.name, 'sha256', f.sha256, 'slot_id', p_slot), btrim(p_reason));
  RETURN jsonb_build_object('status', p_status);
END $$;

-- The retry timer purges held files nobody decided within 30 days (the bytes go; the row stays as a log).
CREATE OR REPLACE FUNCTION inbound_files_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.inbound_require_files();
  UPDATE public.inbound_files SET status = 'purged', data = NULL, decided_at = now(), decision_reason = 'not decided within 30 days' WHERE status = 'held' AND created_at < now() - interval '30 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_store_file(uuid,text,text,text,bytea)', 'admin_inbound_files(uuid,integer)', 'admin_inbound_file_data(uuid)', 'admin_inbound_file_decide(uuid,text,uuid,text)', 'inbound_files_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON inbound_files TO pmis_definer;
  GRANT SELECT, UPDATE ON inbound_files TO pmis_reset_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['inbound_store_file(uuid,text,text,text,bytea)', 'admin_inbound_files(uuid,integer)', 'admin_inbound_file_data(uuid)', 'admin_inbound_file_decide(uuid,text,uuid,text)', 'inbound_files_purge()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: held files are a log like the requests (patched in place, idempotent).
DO $$
DECLARE def text; n2 text := '''inbound_requests'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('inbound_files' IN def) = 0 THEN
    IF position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the inbound log list was not found'; END IF;
    def := replace(def, n2, n2 || '''inbound_files'', ');
    EXECUTE def;
  END IF;
END $$;
