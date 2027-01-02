-- 202701021751_report_public_share (R2-12): an expiring, read-only link to a saved report snapshot, behind a switch that is OFF by default.
-- Mirror: db/sql/202701021751_report_public_share.sql (byte-identical). Needs 8617, 8621, 8622 (Report Center).
--
-- A signed-in user who may run a report can turn that run into a link. The link opens the SAVED figures of that run (a snapshot, as of the time it was made) and
-- nothing else: no live data, no other report, no sign-in, no edit. The link is a random secret shown once; only its hash is stored. It stops working at its expiry
-- (short by default, 1 to 14 days, 3 unless changed), when its maker or an admin revokes it, or when the switch is turned OFF.
-- The switch is setting reports.public_share {"enabled": false, "days": 3} (Settings > Data > Reports; System Admin or an all-regions settings delegate, a reason,
-- If-Match, audited). While it is OFF no link can be made and every link answers "not found".
-- Additive. Door table report_shares (RLS, KEEP in data_reset_plan, sham_definer). No existing permission, grant or rule is changed.
--   1. setting + reports_public_share_json / admin_set_reports_public_share
--   2. report_shares + report_share_create / _list / _revoke / _open

SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.public_share', '{"enabled": false, "days": 3}'::jsonb,
        'Report Center (8628): an expiring read-only link to a saved report. OFF by default; days is the default life of a link (1 to 14). Changed in Settings > Data > Reports.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reports_public_share_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; d integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.public_share';
  d := CASE WHEN coalesce(s.value ->> 'days', '') ~ '^[0-9]{1,2}$' AND (s.value ->> 'days')::integer BETWEEN 1 AND 14 THEN (s.value ->> 'days')::integer ELSE 3 END;
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'days', d, 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('reports.public_share'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_public_share(p_enabled boolean, p_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 14 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/days', 'invalid', '1 to 14 days.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.public_share', '{"enabled": false, "days": 3}'::jsonb, 'Report Center (8628).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.public_share' FOR UPDATE;
  cur := public.reports_public_share_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'days')::integer = p_days THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'days', p_days), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'reports.public_share';
  res := public.reports_public_share_json();
  PERFORM public.log_audit_write('reports_public_share_update', 'setting', 'reports.public_share',
    jsonb_build_object('enabled', cur -> 'enabled', 'days', cur -> 'days'), jsonb_build_object('enabled', res -> 'enabled', 'days', res -> 'days'), btrim(p_reason));
  RETURN res;
END $$;

CREATE TABLE IF NOT EXISTS report_shares (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
  report_key  text NOT NULL CHECK (char_length(report_key) BETWEEN 1 AND 60),
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  as_of       timestamptz(6) NOT NULL,
  row_count   integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  snapshot    jsonb NOT NULL,
  created_by  uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  expires_at  timestamptz(6) NOT NULL,
  revoked_at  timestamptz(6),
  revoked_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  open_count  integer NOT NULL DEFAULT 0 CHECK (open_count >= 0),
  last_opened_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS report_shares_by_creator ON report_shares (created_by, created_at DESC);
COMMENT ON TABLE report_shares IS 'Report Center (8628): expiring read-only links to a saved report snapshot. Only the hash of the secret is stored. Door table.';
ALTER TABLE report_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_shares FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_shares' AND policyname = 'report_shares_door') THEN
    CREATE POLICY report_shares_door ON report_shares FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Makes one link from a snapshot the API just read as the caller. Refuses (403 action_forbidden) while the switch is OFF. At most 20 live links per person.
CREATE OR REPLACE FUNCTION report_share_create(p_key text, p_params jsonb, p_snapshot jsonb, p_as_of timestamptz, p_rows integer, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); sw jsonb; sid uuid; exp timestamptz;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  sw := public.reports_public_share_json();
  IF NOT (sw ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Public report links are switched OFF in Settings > Data > Reports.'));
  END IF;
  IF p_token_hash IS NULL OR char_length(p_token_hash) <> 64 THEN RAISE EXCEPTION 'bad token hash'; END IF;
  IF (SELECT count(*) FROM public.report_shares x WHERE x.created_by = a AND x.revoked_at IS NULL AND x.expires_at > now()) >= 20 THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'You have 20 live links. Revoke one first.'));
  END IF;
  exp := now() + make_interval(days => (sw ->> 'days')::integer);
  INSERT INTO public.report_shares (token_hash, report_key, params, as_of, row_count, snapshot, created_by, expires_at)
  VALUES (p_token_hash, p_key, coalesce(p_params, '{}'::jsonb), p_as_of, greatest(coalesce(p_rows, 0), 0), p_snapshot, a, exp) RETURNING id INTO sid;
  PERFORM public.log_audit_write('report_share_create', 'report_share', sid::text, NULL, jsonb_build_object('report', p_key, 'rows', p_rows, 'expires_at', exp), NULL);
  RETURN jsonb_build_object('id', sid, 'expires_at', exp, 'as_of', p_as_of);
END $$;

-- The caller's own links (a System Admin with Settings view sees all), newest first. Never the secret and never the figures.
CREATE OR REPLACE FUNCTION report_share_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); adm boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL;
  RETURN coalesce((
    SELECT jsonb_agg(j ORDER BY (j ->> 'created_at') DESC) FROM (
      SELECT jsonb_build_object('id', s.id, 'report_key', s.report_key, 'as_of', s.as_of, 'row_count', s.row_count, 'created_by', s.created_by, 'created_by_name', u.display_name,
        'created_at', s.created_at, 'expires_at', s.expires_at, 'revoked_at', s.revoked_at, 'open_count', s.open_count, 'last_opened_at', s.last_opened_at,
        'state', CASE WHEN s.revoked_at IS NOT NULL THEN 'revoked' WHEN s.expires_at <= now() THEN 'expired' ELSE 'live' END) AS j
      FROM public.report_shares s JOIN public.users u ON u.id = s.created_by
      WHERE (adm OR s.created_by = a) AND s.created_at > now() - interval '60 days' ORDER BY s.created_at DESC LIMIT 100) q), '[]'::jsonb);
END $$;

-- Revoke: its maker, or a System Admin with Settings view. Idempotent for a link already revoked.
CREATE OR REPLACE FUNCTION report_share_revoke(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.report_shares%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.report_shares x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT (s.created_by = a OR (public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF s.revoked_at IS NULL THEN
    UPDATE public.report_shares SET revoked_at = now(), revoked_by = a WHERE id = p_id;
    PERFORM public.log_audit_write('report_share_revoke', 'report_share', p_id::text, NULL, jsonb_build_object('report', s.report_key), NULL);
  END IF;
END $$;

-- The public read: needs no sign-in. Returns the saved snapshot while the switch is ON, the link is not revoked and not expired; otherwise null (the API answers 404,
-- the same for a wrong secret, a revoked, an expired link and a switch that is OFF, so nothing is learned from the answer). Counts the opening.
CREATE OR REPLACE FUNCTION report_share_open(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.report_shares%ROWTYPE; st public.settings%ROWTYPE;
BEGIN
  -- grant-gate: anonymous public-token door; the write is a counter on the matched row.
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO st FROM public.settings WHERE key = 'reports.public_share';
  IF NOT FOUND OR coalesce((st.value ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.report_shares x WHERE x.token_hash = p_token_hash;
  IF NOT FOUND OR s.revoked_at IS NOT NULL OR s.expires_at <= now() THEN RETURN NULL; END IF;
  UPDATE public.report_shares SET open_count = open_count + 1, last_opened_at = now() WHERE id = s.id;
  RETURN jsonb_build_object('snapshot', s.snapshot, 'expires_at', s.expires_at);
END $$;

-- data reset: KEEP (the record of what was shared), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_shares''' IN def) = 0 THEN
    IF position('''report_deliveries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_deliveries anchor was not found (8621 first)'; END IF;
    EXECUTE replace(def, '''report_deliveries''', '''report_deliveries'', ''report_shares''');
  END IF;
END $$;

ALTER TABLE public.report_shares OWNER TO sham_definer;
REVOKE ALL ON public.report_shares FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.report_shares FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.report_shares FROM sham_app;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.report_shares TO sham_definer;
GRANT SELECT, UPDATE ON public.report_shares TO pmis_reset_owner;
GRANT SELECT ON public.users TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_public_share_json()', 'admin_set_reports_public_share(boolean,integer,text,integer)', 'report_share_create(text,jsonb,jsonb,timestamptz,integer,text)',
    'report_share_list()', 'report_share_revoke(uuid)', 'report_share_open(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION reports_public_share_json(), admin_set_reports_public_share(boolean, integer, text, integer), report_share_create(text, jsonb, jsonb, timestamptz, integer, text),
      report_share_list(), report_share_revoke(uuid), report_share_open(text) TO sham_app;
  END IF;
END $$;
