-- 9433_inbound_pull (REG-PROP-6, contract 0.15.9433): a scheduled pull joins the signed push of the inbound integrations (4084).
-- Mirror: db/sql/9433_inbound_pull.sql (kept byte-identical).
--
-- A source gains an optional pull: an https URL the API job timer asks on an interval, the body fed through the same map-and-draft
-- path as a signed push (inbound_receive: the same map, type checks, daily cap, dry run and request log; a pull opens entry drafts
-- only, never submits or approves). Off by default: a source has no pull until an admin sets its URL, and the pull runs only while
-- the source is enabled. The pull token is encrypted with the existing key (AES-256-GCM, the source id as authenticated data), like
-- a signing secret, and is never returned after saving. The URL must be https and resolve to public addresses only (the same guard
-- as an outbound webhook), checked when the URL is saved.
-- No new table, no permission key, no grant change: the doors keep admin.settings and the 4084 grants pattern. Nothing is deleted.

ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS pull_url text CHECK (pull_url IS NULL OR (pull_url ~ '^https://' AND char_length(pull_url) <= 500));
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS pull_interval_min integer NOT NULL DEFAULT 60 CHECK (pull_interval_min BETWEEN 5 AND 10080);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS pull_token_enc text;
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS pull_last_at timestamptz;

-- The admin door: set or clear (p_url NULL) the pull of a source. p_token_enc NULL keeps the token, the empty string clears it.
CREATE OR REPLACE FUNCTION admin_save_inbound_pull(p_id uuid, p_url text, p_interval integer, p_token_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.inbound_sources%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  IF p_url IS NOT NULL AND (p_url !~ '^https://' OR char_length(p_url) > 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/pull_url', 'invalid', 'An https URL of up to 500 characters.'))));
  END IF;
  before := jsonb_build_object('pull_url', cur.pull_url, 'pull_interval_min', cur.pull_interval_min, 'pull_token', cur.pull_token_enc IS NOT NULL);
  UPDATE public.inbound_sources
     SET pull_url = nullif(btrim(p_url), ''), pull_interval_min = coalesce(p_interval, pull_interval_min),
         pull_token_enc = CASE WHEN p_token_enc IS NULL THEN pull_token_enc WHEN p_token_enc = '' THEN NULL ELSE p_token_enc END,
         pull_last_at = CASE WHEN nullif(btrim(p_url), '') IS DISTINCT FROM cur.pull_url THEN NULL ELSE pull_last_at END,
         rev = rev + 1, updated_at = clock_timestamp()
   WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_pull_save', 'inbound_source', p_id::text, before,
    jsonb_build_object('pull_url', nullif(btrim(p_url), ''), 'pull_interval_min', coalesce(p_interval, cur.pull_interval_min),
      'pull_token', CASE WHEN p_token_enc IS NULL THEN cur.pull_token_enc IS NOT NULL WHEN p_token_enc = '' THEN false ELSE true END), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

-- The sources due for a pull: on, not archived, with a URL, whose interval has passed (never pulled first).
CREATE OR REPLACE FUNCTION inbound_pull_due(p_limit integer) RETURNS TABLE (source_id uuid, url text, token_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Only the signed inbound job may call this (it returns the encrypted tokens); a plain via=job setting does not stand in for the signed context (9421 pattern).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN RAISE EXCEPTION 'inbound_pull_due: job only' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT s.id, s.pull_url, s.pull_token_enc FROM public.inbound_sources s
  WHERE s.enabled AND s.archived_at IS NULL AND s.pull_url IS NOT NULL
    AND (s.pull_last_at IS NULL OR s.pull_last_at + make_interval(mins => s.pull_interval_min) <= now())
  ORDER BY s.pull_last_at NULLS FIRST LIMIT greatest(1, least(p_limit, 20));
END
$$;

-- Marks one pull attempt (success or failure): the interval is the throttle.
CREATE OR REPLACE FUNCTION inbound_pull_mark(p_source uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Only the pull job may mark an attempt.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN RAISE EXCEPTION 'inbound_pull_mark: job only' USING ERRCODE = '42501'; END IF;
  UPDATE public.inbound_sources SET pull_last_at = now() WHERE id = p_source;
END
$$;

-- The overview shows the pull of each source (never the token), patched in place and idempotent.
DO $$
DECLARE def text; marker text := E'''ip_allowlist'', to_jsonb(s.ip_allowlist),';
BEGIN
  def := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  IF position('pull_url' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'inbound_overview_json() has no ip_allowlist entry to anchor on'; END IF;
    EXECUTE replace(def, marker, marker || E'\n    ''pull_url'', s.pull_url, ''pull_interval_min'', s.pull_interval_min, ''pull_last_at'', s.pull_last_at, ''pull_token'', s.pull_token_enc IS NOT NULL,');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_inbound_pull(uuid,text,integer,text,text)', 'inbound_pull_due(integer)', 'inbound_pull_mark(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_save_inbound_pull(uuid,text,integer,text,text)', 'inbound_pull_due(integer)', 'inbound_pull_mark(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
