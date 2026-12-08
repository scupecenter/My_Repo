-- 4084_inbound_integrations (links review gap 12): inbound integrations, signed pushes from an outside system that open ENTRY DRAFTS. Additive. Off by default.
-- Mirror: db/sql/4084_inbound_integrations.sql (kept byte-identical to apps/api/prisma/migrations/4084_inbound_integrations/migration.sql).
--
-- An admin (admin.settings) defines a SOURCE in Settings: a code, the register it feeds, an optional record type and site, and a per-source field map
-- (external key -> register field). Each source has its own signing KEYS (several may be active at once so a key can be rotated without a gap; a key is revoked,
-- never deleted). A request is accepted only when: the source exists and is enabled, the caller address is on the optional allowlist, the HMAC-SHA256
-- signature over `<timestamp>.<nonce>.<body>` verifies with an active key (checked by the API), the timestamp is within 5 minutes, the nonce was never used
-- before for that source (replay), the per-minute rate limit and the daily cap hold. An accepted request becomes ONE entry draft (fa_new_draft, never
-- submitted, never approved) with the mapped fields. A new source starts in dry-run: the same checks and mapping run and are logged, no draft is made.
-- Every request of a known source is logged, accepted and rejected (never the secret, never the signature). A failure of the draft is retried with
-- back-off (5 tries, then dead) and can be retried by hand. Nothing here writes an approved record, and no existing table changes.
--   Tables: inbound_sources (configuration, KEEP in a reset), inbound_keys (configuration, KEEP), inbound_requests (a log).
--   Admin doors (admin.settings, all regions, a reason, audited): admin_inbound_overview, admin_save_inbound_source, admin_inbound_add_key,
--   admin_inbound_revoke_key, admin_inbound_requests, admin_inbound_retry, admin_inbound_preview (the test button: maps a sample body, writes nothing).
--   Receiver doors (no user, called by the API route and the retry job): inbound_source_for, inbound_receive, inbound_retry_due.

CREATE TABLE IF NOT EXISTS inbound_sources (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{2,39}$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  register_key text NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE,
  record_type text,
  site_id uuid,
  field_map jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(field_map) = 'array'),
  enabled boolean NOT NULL DEFAULT false,
  dry_run boolean NOT NULL DEFAULT true,
  daily_cap integer NOT NULL DEFAULT 200 CHECK (daily_cap BETWEEN 1 AND 5000),
  rate_per_min integer NOT NULL DEFAULT 60 CHECK (rate_per_min BETWEEN 1 AND 600),
  ip_allowlist text[] NOT NULL DEFAULT '{}',
  archived_at timestamptz,
  rev integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inbound_keys (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES inbound_sources (id),
  key_id text NOT NULL UNIQUE CHECK (key_id ~ '^ik_[0-9a-f]{16}$'),
  secret_enc text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS inbound_keys_source_idx ON inbound_keys (source_id, status);

CREATE TABLE IF NOT EXISTS inbound_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES inbound_sources (id),
  key_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  ip text,
  nonce text,
  body_sha256 text,
  status text NOT NULL CHECK (status IN ('accepted', 'dry_run', 'rejected', 'retry', 'dead')),
  reason text,
  payload jsonb,
  mapped jsonb,
  record_id uuid,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS inbound_requests_nonce_uq ON inbound_requests (source_id, nonce) WHERE nonce IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbound_requests_source_idx ON inbound_requests (source_id, received_at DESC);
CREATE INDEX IF NOT EXISTS inbound_requests_due_idx ON inbound_requests (next_attempt_at) WHERE status = 'retry';
REVOKE ALL ON inbound_sources, inbound_keys, inbound_requests FROM PUBLIC;

-- Is the caller address allowed? An empty allowlist allows every address.
CREATE OR REPLACE FUNCTION inbound_ip_ok(p_allow text[], p_ip text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE a text;
BEGIN
  IF coalesce(cardinality(p_allow), 0) = 0 THEN RETURN true; END IF;
  IF p_ip IS NULL THEN RETURN false; END IF;
  FOREACH a IN ARRAY p_allow LOOP
    BEGIN
      IF p_ip::inet <<= a::inet THEN RETURN true; END IF;
    EXCEPTION WHEN OTHERS THEN CONTINUE;
    END;
  END LOOP;
  RETURN false;
END $$;

-- The mapping of one body. Returns {mapped: {...}, errors: [...]}. Pure: reads the source and its register fields, writes nothing.
-- A map entry reads a top level key or a dotted path of the body; only text, number and true/false values are taken; each value must fit the type of the field.
CREATE OR REPLACE FUNCTION inbound_map_body(p_source uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.inbound_sources%ROWTYPE; m jsonb; v jsonb; f public.register_fields%ROWTYPE; out jsonb := '{}'::jsonb; errs jsonb := '[]'::jsonb; txt text;
BEGIN
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND THEN RETURN jsonb_build_object('mapped', '{}'::jsonb, 'errors', jsonb_build_array('no_source')); END IF;
  IF jsonb_typeof(p_body) <> 'object' THEN RETURN jsonb_build_object('mapped', '{}'::jsonb, 'errors', jsonb_build_array('body_not_object')); END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(s.field_map) LOOP
    v := p_body #> string_to_array(m ->> 'from', '.');
    IF v IS NULL OR jsonb_typeof(v) = 'null' THEN CONTINUE; END IF;
    SELECT * INTO f FROM public.register_fields x WHERE x.register_key = s.register_key AND x.code = m ->> 'to';
    IF NOT FOUND THEN errs := errs || to_jsonb('unknown_field:' || (m ->> 'to')); CONTINUE; END IF;
    IF jsonb_typeof(v) NOT IN ('string', 'number', 'boolean') THEN errs := errs || to_jsonb('not_a_value:' || (m ->> 'from')); CONTINUE; END IF;
    txt := v #>> '{}';
    IF char_length(txt) > 2000 THEN errs := errs || to_jsonb('too_long:' || (m ->> 'from')); CONTINUE; END IF;
    BEGIN
      IF f.field_type = 'number' THEN
        out := out || jsonb_build_object(f.code, txt::numeric);
      ELSIF f.field_type = 'date' THEN
        out := out || jsonb_build_object(f.code, to_char(txt::date, 'YYYY-MM-DD'));
      ELSIF f.field_type = 'yes_no' THEN
        out := out || jsonb_build_object(f.code, lower(txt) IN ('true', 'yes', '1'));
        IF lower(txt) NOT IN ('true', 'false', 'yes', 'no', '1', '0') THEN errs := errs || to_jsonb('not_yes_no:' || (m ->> 'from')); END IF;
      ELSIF f.field_type = 'list' AND jsonb_typeof(f.options) = 'array' AND NOT (f.options ? txt) THEN
        errs := errs || to_jsonb('not_an_option:' || (m ->> 'from'));
      ELSIF f.field_type IN ('text', 'list') THEN
        out := out || jsonb_build_object(f.code, txt);
      ELSE
        errs := errs || to_jsonb('unsupported_type:' || f.code);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || to_jsonb('bad_value:' || (m ->> 'from'));
    END;
  END LOOP;
  IF out = '{}'::jsonb AND jsonb_array_length(errs) = 0 THEN errs := errs || to_jsonb('nothing_mapped'::text); END IF;
  RETURN jsonb_build_object('mapped', out, 'errors', errs);
END $$;

-- Builds the draft (or logs the dry run) for one logged request. Returns the new status. Never raises: an unexpected failure becomes a retry.
CREATE OR REPLACE FUNCTION inbound_ingest(p_request uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; res jsonb; draft uuid; reg int; st text; why text;
BEGIN
  SELECT * INTO r FROM public.inbound_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('accepted', 'retry') OR r.payload IS NULL THEN RETURN coalesce(r.status, 'missing'); END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE id = r.source_id;
  IF NOT s.enabled OR s.archived_at IS NOT NULL THEN
    UPDATE public.inbound_requests SET status = 'dead', reason = 'source_off', payload = NULL, next_attempt_at = NULL WHERE id = r.id;
    RETURN 'dead';
  END IF;
  res := public.inbound_map_body(s.id, r.payload);
  IF jsonb_array_length(res -> 'errors') > 0 THEN
    UPDATE public.inbound_requests SET status = 'rejected', reason = left((res -> 'errors' ->> 0), 200), payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
    RETURN 'rejected';
  END IF;
  IF s.dry_run THEN
    UPDATE public.inbound_requests SET status = 'dry_run', mapped = res -> 'mapped', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
    RETURN 'dry_run';
  END IF;
  BEGIN
    SELECT x.region_id INTO reg FROM public.sites x WHERE x.id = s.site_id;
    draft := public.fa_new_draft(s.register_key, s.record_type, s.site_id, reg, res -> 'mapped');
    UPDATE public.inbound_requests SET status = 'accepted', mapped = res -> 'mapped', record_id = draft, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
    RETURN 'accepted';
  EXCEPTION WHEN OTHERS THEN
    why := left(SQLERRM, 200);
    st := CASE WHEN r.attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END;
    UPDATE public.inbound_requests SET status = st, reason = why, attempts = attempts + 1,
      next_attempt_at = CASE WHEN st = 'retry' THEN now() + (interval '1 minute' * power(3, least(attempts, 3))) END WHERE id = r.id;
    RETURN st;
  END;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Receiver doors (no user: the API route and the retry job call them in a job context)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inbound_source_for(p_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', s.id, 'enabled', s.enabled AND s.archived_at IS NULL, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'key_id', k.key_id, 'secret_enc', k.secret_enc)), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id AND k.status = 'active' AND (k.expires_at IS NULL OR k.expires_at > now())))
    FROM public.inbound_sources s WHERE s.code = p_code
$$;

-- Logs a rejection of a known source (no nonce, no payload). A flood guard: at most 2000 rejected rows per source and day.
CREATE OR REPLACE FUNCTION inbound_reject(p_source uuid, p_key text, p_ip text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.inbound_require_receive();
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= date_trunc('day', now())) >= 2000 THEN RETURN; END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', left(p_reason, 200));
END $$;


-- Claude audit on #2101: inbound_receive is a SECURITY DEFINER writer granted to the application role (the receiver is public: no session, so no
-- actor to check), and the HMAC/key proof lived only in the Node layer. SQL running as the application role (an injection, a bug) could accept a
-- push, write the request log and open an entry draft without the signature ever being verified. The gate is the signed job context of 0069:
-- the API opens job_name 'inbound_receive' only after the key, timestamp and HMAC are verified (inbound.service.ts inJob); the application role
-- cannot mint that context itself. REVOKE EXECUTE is not possible: the public receiver runs as the application role and calls this function.
CREATE OR REPLACE FUNCTION inbound_require_receive() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN
    RAISE EXCEPTION 'inbound receive: a verified inbound_receive job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION inbound_require_receive() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION inbound_require_receive() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION inbound_require_receive() TO pmis_definer;
END $$;

-- One signed request that passed the API checks (key, timestamp, signature). Does the replay, rate and cap checks, logs, then makes the draft.
-- Returns {http, status, reason, request_id}.
CREATE OR REPLACE FUNCTION inbound_receive(p_source uuid, p_key text, p_ip text, p_nonce text, p_sha text, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.inbound_sources%ROWTYPE; rid uuid; st text; why text;
BEGIN
  PERFORM public.inbound_require_receive();
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND OR NOT s.enabled OR s.archived_at IS NOT NULL THEN
    IF FOUND THEN PERFORM public.inbound_reject(p_source, p_key, p_ip, 'source_off'); END IF;
    RETURN jsonb_build_object('http', 403, 'status', 'rejected', 'reason', 'source_off');
  END IF;
  IF p_nonce IS NULL OR p_nonce !~ '^[A-Za-z0-9_-]{8,64}$' THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'bad_nonce');
    RETURN jsonb_build_object('http', 400, 'status', 'rejected', 'reason', 'bad_nonce');
  END IF;
  IF EXISTS (SELECT 1 FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce = p_nonce) THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'replay');
    RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'replay');
  END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce IS NOT NULL AND x.received_at > now() - interval '1 minute') >= s.rate_per_min THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'rate_limited');
    RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'rate_limited');
  END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce IS NOT NULL AND x.received_at >= date_trunc('day', now())) >= s.daily_cap THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'daily_cap');
    RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'daily_cap');
  END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, nonce, body_sha256, status, payload)
  VALUES (p_source, left(p_key, 40), left(p_ip, 64), p_nonce, left(p_sha, 64), 'accepted', p_body) RETURNING id INTO rid;
  UPDATE public.inbound_keys SET last_used_at = now() WHERE key_id = p_key AND source_id = p_source;
  st := public.inbound_ingest(rid);
  SELECT x.reason INTO why FROM public.inbound_requests x WHERE x.id = rid;
  RETURN jsonb_build_object('http', CASE st WHEN 'rejected' THEN 422 WHEN 'dead' THEN 500 ELSE 202 END, 'status', st, 'reason', why, 'request_id', rid);
END $$;

-- The retry job: draws the due retries and tries each once.
CREATE OR REPLACE FUNCTION inbound_retry_due(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT x.id FROM public.inbound_requests x WHERE x.status = 'retry' AND x.next_attempt_at <= now()
            ORDER BY x.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE SKIP LOCKED LOOP
    PERFORM public.inbound_ingest(r.id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Admin doors (admin.settings, all regions, a reason, audited). The secret is stored encrypted by the API; it is shown once and cannot be read back.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- strict door rule: the overview reads the sources, keys and request counts (revoked from pmis_app, C3); System Admin or a delegate only
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('sources', coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'code', s.code, 'label', s.label, 'register_key', s.register_key, 'record_type', s.record_type, 'site_id', s.site_id, 'field_map', s.field_map,
    'enabled', s.enabled, 'dry_run', s.dry_run, 'daily_cap', s.daily_cap, 'rate_per_min', s.rate_per_min, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'archived', s.archived_at IS NOT NULL, 'rev', s.rev,
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('key_id', k.key_id, 'status', k.status, 'created_at', k.created_at, 'expires_at', k.expires_at, 'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id),
    'today', (SELECT jsonb_build_object('accepted', count(*) FILTER (WHERE x.status = 'accepted'), 'dry_run', count(*) FILTER (WHERE x.status = 'dry_run'),
                'rejected', count(*) FILTER (WHERE x.status = 'rejected'), 'retry', count(*) FILTER (WHERE x.status IN ('retry', 'dead')))
                FROM public.inbound_requests x WHERE x.source_id = s.id AND x.received_at >= date_trunc('day', now()))
  ) ORDER BY s.code), '[]'::jsonb)) FROM public.inbound_sources s);
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION admin_save_inbound_source(p_id uuid, p_code text, p_label text, p_register text, p_type text, p_site uuid, p_map jsonb, p_enabled boolean,
  p_dry_run boolean, p_cap integer, p_rate integer, p_ips text[], p_reason text, p_rev integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; cur public.inbound_sources%ROWTYPE; d public.register_definitions%ROWTYPE; m jsonb; froms text[] := '{}'; tos text[] := '{}'; ip text; before jsonb; after jsonb;
        mp jsonb := coalesce(p_map, '[]'::jsonb); en boolean := coalesce(p_enabled, false);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF FOUND THEN
    IF p_rev IS NOT NULL AND p_rev <> cur.rev THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
    IF p_code IS DISTINCT FROM cur.code THEN errs := errs || public.reg_err_item('/code', 'immutable', 'The code of a source cannot change.'); END IF;
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_-]{2,39}$' THEN errs := errs || public.reg_err_item('/code', 'invalid', '3 to 40 characters: lower case letters, digits, - and _, starting with a letter.'); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_register;
  IF NOT FOUND THEN
    errs := errs || public.reg_err_item('/register_key', 'invalid', 'A register of the system.');
  ELSE
    IF p_type IS NOT NULL AND NOT (p_type = ANY (d.record_types)) THEN errs := errs || public.reg_err_item('/record_type', 'invalid', 'A record type of the register.'); END IF;
    IF d.site_scoped AND (p_site IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites x WHERE x.id = p_site)) THEN errs := errs || public.reg_err_item('/site_id', 'required', 'This register is kept per site: choose the site the drafts belong to.'); END IF;
    IF NOT d.site_scoped AND p_site IS NOT NULL THEN errs := errs || public.reg_err_item('/site_id', 'invalid', 'This register is not kept per site.'); END IF;
  END IF;
  IF jsonb_typeof(mp) <> 'array' OR jsonb_array_length(mp) > 40 THEN
    errs := errs || public.reg_err_item('/field_map', 'invalid', 'A list of at most 40 entries.');
  ELSE
    FOR m IN SELECT * FROM jsonb_array_elements(mp) LOOP
      IF jsonb_typeof(m) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(m) q WHERE q NOT IN ('from', 'to')) > 0 OR (m ->> 'from') IS NULL OR (m ->> 'to') IS NULL
         OR (m ->> 'from') !~ '^[A-Za-z0-9_]{1,40}(\.[A-Za-z0-9_]{1,40}){0,3}$' THEN
        errs := errs || public.reg_err_item('/field_map', 'invalid', 'Each entry has from (a key or a dotted path of the body) and to (a field of the register).');
      ELSIF (m ->> 'from') = ANY (froms) OR (m ->> 'to') = ANY (tos) THEN
        errs := errs || public.reg_err_item('/field_map', 'duplicate', 'A key and a field appear once each.');
      ELSIF d.register_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = d.register_key AND f.code = m ->> 'to' AND NOT f.derived
                AND f.field_type IN ('text', 'number', 'date', 'list', 'yes_no')) THEN
        errs := errs || public.reg_err_item('/field_map', 'invalid', 'The target must be a typed (not derived) text, number, date, list or yes/no field of the register.');
      END IF;
      froms := froms || (m ->> 'from'); tos := tos || (m ->> 'to');
    END LOOP;
  END IF;
  IF p_cap IS NULL OR p_cap NOT BETWEEN 1 AND 5000 THEN errs := errs || public.reg_err_item('/daily_cap', 'invalid', '1 to 5000.'); END IF;
  IF p_rate IS NULL OR p_rate NOT BETWEEN 1 AND 600 THEN errs := errs || public.reg_err_item('/rate_per_min', 'invalid', '1 to 600.'); END IF;
  IF coalesce(cardinality(p_ips), 0) > 50 THEN errs := errs || public.reg_err_item('/ip_allowlist', 'invalid', 'At most 50 addresses or ranges.'); END IF;
  FOREACH ip IN ARRAY coalesce(p_ips, '{}') LOOP
    BEGIN PERFORM ip::inet; EXCEPTION WHEN OTHERS THEN errs := errs || public.reg_err_item('/ip_allowlist', 'invalid', 'An address or a range, such as 203.0.113.7 or 203.0.113.0/24.'); EXIT; END;
  END LOOP;
  IF en AND (jsonb_typeof(mp) <> 'array' OR jsonb_array_length(mp) = 0) THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'Add at least one field map entry before switching a source on.'); END IF;
  IF en AND NOT EXISTS (SELECT 1 FROM public.inbound_keys k WHERE k.source_id = p_id AND k.status = 'active') THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'Create a signing key before switching a source on.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.inbound_sources (id, code, label, register_key, record_type, site_id, field_map, enabled, dry_run, daily_cap, rate_per_min, ip_allowlist, created_by)
    VALUES (p_id, p_code, btrim(p_label), p_register, p_type, p_site, mp, false, true, p_cap, p_rate, coalesce(p_ips, '{}'), public.app_actor());
    before := NULL;
  ELSE
    before := jsonb_build_object('label', cur.label, 'register_key', cur.register_key, 'record_type', cur.record_type, 'site_id', cur.site_id, 'field_map', cur.field_map, 'enabled', cur.enabled,
      'dry_run', cur.dry_run, 'daily_cap', cur.daily_cap, 'rate_per_min', cur.rate_per_min, 'ip_allowlist', to_jsonb(cur.ip_allowlist));
    UPDATE public.inbound_sources SET label = btrim(p_label), register_key = p_register, record_type = p_type, site_id = p_site, field_map = mp, enabled = en,
      dry_run = coalesce(p_dry_run, dry_run), daily_cap = p_cap, rate_per_min = p_rate, ip_allowlist = coalesce(p_ips, '{}'), rev = rev + 1, updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id;
  after := jsonb_build_object('code', cur.code, 'label', cur.label, 'register_key', cur.register_key, 'record_type', cur.record_type, 'site_id', cur.site_id, 'field_map', cur.field_map,
    'enabled', cur.enabled, 'dry_run', cur.dry_run, 'daily_cap', cur.daily_cap, 'rate_per_min', cur.rate_per_min, 'ip_allowlist', to_jsonb(cur.ip_allowlist));
  PERFORM public.log_audit_write('inbound_source_save', 'inbound_source', p_id::text, before, after, btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_archive(p_id uuid, p_archived boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.inbound_sources%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.inbound_sources SET archived_at = CASE WHEN coalesce(p_archived, true) THEN coalesce(archived_at, now()) ELSE NULL END,
    enabled = CASE WHEN coalesce(p_archived, true) THEN false ELSE enabled END, rev = rev + 1, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_source_archive', 'inbound_source', p_id::text, jsonb_build_object('archived', cur.archived_at IS NOT NULL),
    jsonb_build_object('archived', coalesce(p_archived, true)), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

-- p_id and p_key_id are generated by the API (p_id is the authenticated data of the encrypted secret). A source keeps at most 3 active keys, so a key is rotated by
-- adding the new one, switching the sender over, then revoking the old one.
CREATE OR REPLACE FUNCTION admin_inbound_add_key(p_source uuid, p_id uuid, p_key_id text, p_secret_enc text, p_expires timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.inbound_sources WHERE id = p_source AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_secret_enc IS NULL OR p_key_id IS NULL OR p_key_id !~ '^ik_[0-9a-f]{16}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/key', 'invalid', 'A key id and an encrypted secret.'))));
  END IF;
  IF p_expires IS NOT NULL AND p_expires <= now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/expires_at', 'invalid', 'A time in the future.'))));
  END IF;
  IF (SELECT count(*) FROM public.inbound_keys k WHERE k.source_id = p_source AND k.status = 'active') >= 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/key', 'limit', 'At most 3 active keys: revoke one first.'))));
  END IF;
  INSERT INTO public.inbound_keys (id, source_id, key_id, secret_enc, expires_at, created_by) VALUES (p_id, p_source, p_key_id, p_secret_enc, p_expires, public.app_actor());
  PERFORM public.log_audit_write('inbound_key_add', 'inbound_source', p_source::text, NULL, jsonb_build_object('key_id', p_key_id, 'expires_at', p_expires), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_revoke_key(p_key_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.inbound_keys%ROWTYPE; off boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO k FROM public.inbound_keys WHERE key_id = p_key_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.inbound_keys SET status = 'revoked', revoked_at = coalesce(revoked_at, now()) WHERE id = k.id;
  IF NOT EXISTS (SELECT 1 FROM public.inbound_keys x WHERE x.source_id = k.source_id AND x.status = 'active' AND (x.expires_at IS NULL OR x.expires_at > now())) THEN
    UPDATE public.inbound_sources SET enabled = false, rev = rev + 1, updated_at = clock_timestamp() WHERE id = k.source_id AND enabled;
    off := FOUND;
  END IF;
  PERFORM public.log_audit_write('inbound_key_revoke', 'inbound_source', k.source_id::text, jsonb_build_object('key_id', p_key_id, 'status', k.status),
    jsonb_build_object('key_id', p_key_id, 'status', 'revoked', 'source_switched_off', off), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_requests(p_source uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.received_at DESC), '[]'::jsonb) FROM (
    SELECT x.id, x.key_id, x.received_at, x.ip, x.status, x.reason, x.mapped, x.record_id, x.attempts, x.next_attempt_at, (x.payload IS NOT NULL) AS can_retry
      FROM public.inbound_requests x WHERE x.source_id = p_source ORDER BY x.received_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q);
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_retry(p_request uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; st text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.inbound_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status NOT IN ('retry', 'dead') OR r.payload IS NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.inbound_requests SET status = 'retry', next_attempt_at = now(), attempts = least(attempts, 4) WHERE id = r.id;
  st := public.inbound_ingest(r.id);
  PERFORM public.log_audit_write('inbound_request_retry', 'inbound_request', r.id::text, jsonb_build_object('status', r.status), jsonb_build_object('status', st), btrim(p_reason));
  RETURN jsonb_build_object('status', st);
END $$;

-- The test button: maps a sample body with the source's field map and says what a draft would carry. Writes nothing.
CREATE OR REPLACE FUNCTION admin_inbound_preview(p_source uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.inbound_sources%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.inbound_map_body(p_source, p_body) || jsonb_build_object('dry_run', true, 'register_key', s.register_key, 'record_type', s.record_type);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_ip_ok(text[],text)', 'inbound_map_body(uuid,jsonb)', 'inbound_ingest(uuid)', 'inbound_source_for(text)', 'inbound_reject(uuid,text,text,text)',
    'inbound_receive(uuid,text,text,text,text,jsonb)', 'inbound_retry_due(integer)', 'inbound_overview_json()', 'admin_inbound_overview()',
    'admin_save_inbound_source(uuid,text,text,text,text,uuid,jsonb,boolean,boolean,integer,integer,text[],text,integer)', 'admin_inbound_archive(uuid,boolean,text)',
    'admin_inbound_add_key(uuid,uuid,text,text,timestamptz,text)', 'admin_inbound_revoke_key(text,text)', 'admin_inbound_requests(uuid,integer)',
    'admin_inbound_retry(uuid,text)', 'admin_inbound_preview(uuid,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON inbound_sources, inbound_keys, inbound_requests TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['inbound_ip_ok(text[],text)', 'inbound_source_for(text)', 'inbound_receive(uuid,text,text,text,text,jsonb)', 'inbound_retry_due(integer)',
      'admin_inbound_overview()', 'admin_save_inbound_source(uuid,text,text,text,text,uuid,jsonb,boolean,boolean,integer,integer,text[],text,integer)', 'admin_inbound_archive(uuid,boolean,text)',
      'admin_inbound_add_key(uuid,uuid,text,text,timestamptz,text)', 'admin_inbound_revoke_key(text,text)', 'admin_inbound_requests(uuid,integer)', 'admin_inbound_retry(uuid,text)',
      'admin_inbound_preview(uuid,jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: sources and keys are configuration (KEEP), requests a log. data_reset_plan() is an accumulating function: patched in place, idempotently.
GRANT SELECT, UPDATE ON inbound_sources, inbound_keys, inbound_requests TO pmis_reset_owner;
DO $$
DECLARE def text; n1 text := '''workflow_definitions'', '; n2 text := '''mail_outbox'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('inbound_sources' IN def) = 0 THEN
    IF position(n1 IN def) = 0 OR position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration or log list was not found'; END IF;
    def := replace(def, n1, n1 || '''inbound_sources'', ''inbound_keys'', ');
    def := replace(def, n2, n2 || '''inbound_requests'', ');
    EXECUTE def;
  END IF;
END $$;
