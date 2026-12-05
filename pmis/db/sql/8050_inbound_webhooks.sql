-- 8050_inbound_webhooks (FT-06): inbound webhooks, off by default. An admin creates a source in Settings > Integrations; the source has a secret
-- (shown once) and a URL POST /integrations/inbound/<source id>. A call is accepted only when the switch integrations.inbound_enabled is on, the
-- disable_export lock is off, the source is active, the HMAC-SHA256 signature over "<timestamp>.<body>" matches (checked by the API with the decrypted
-- secret), the timestamp is within 5 minutes and the delivery id was not seen before (replay guard). An accepted call creates ONE in-app notice for the
-- recipients named on the source (up to 20 active people) with a fixed link path. It never approves, changes a state or writes a record.
-- Tables inbound_sources (configuration, KEEP in a reset) and inbound_events (a journal, 90 days). Both are definer-only like the outbound tables
-- (no grant to the app role; tools/rls-allowlist.txt). Doors (admin.settings, all regions, a reason, audited): admin_inbound_overview,
-- admin_save_inbound_enabled, admin_save_inbound_source, admin_archive_inbound_source, admin_inbound_events. Receive doors (no user): inbound_source_for_receive,
-- inbound_note. Additive; no trigger (the trigger budget is untouched).
-- Mirror: apps/api/prisma/migrations/8050_inbound_webhooks/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS inbound_sources (
  id uuid PRIMARY KEY,
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  secret_enc text NOT NULL,
  recipients uuid[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 20),
  link_path text CHECK (link_path IS NULL OR (char_length(link_path) <= 200 AND link_path ~ '^/[A-Za-z0-9/_.-]*$')),
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  last_received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inbound_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES inbound_sources(id),
  status text NOT NULL CHECK (status IN ('accepted', 'rejected', 'duplicate')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 60),
  delivery_id text CHECK (delivery_id IS NULL OR char_length(delivery_id) <= 100),
  notified integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS inbound_events_replay_idx ON inbound_events (source_id, delivery_id) WHERE status = 'accepted' AND delivery_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbound_events_created_idx ON inbound_events (created_at DESC);
REVOKE ALL ON inbound_sources, inbound_events FROM PUBLIC;

CREATE OR REPLACE FUNCTION inbound_enabled_now() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'integrations.inbound_enabled'), 'false') = 'true'
     AND NOT public.security_lock_active('disable_export')
$$;

CREATE OR REPLACE FUNCTION inbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'integrations.inbound_enabled';
  RETURN jsonb_build_object(
    'enabled', coalesce(s.value #>> '{}', 'false') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'recipients', d.recipients,
        'recipient_names', coalesce((SELECT jsonb_agg(u.display_name ORDER BY u.display_name) FROM public.users u WHERE u.id = ANY (d.recipients)), '[]'::jsonb),
        'link_path', d.link_path, 'active', d.active, 'archived_at', d.archived_at, 'last_received_at', d.last_received_at, 'updated_at', d.updated_at,
        'accepted', (SELECT count(*) FROM public.inbound_events e WHERE e.source_id = d.id AND e.status = 'accepted'),
        'rejected', (SELECT count(*) FROM public.inbound_events e WHERE e.source_id = d.id AND e.status = 'rejected'))
        ORDER BY d.archived_at IS NOT NULL, d.created_at) FROM public.inbound_sources d), '[]'::jsonb));
END
$$;

CREATE OR REPLACE FUNCTION admin_inbound_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.inbound_overview_json();
END
$$;

CREATE OR REPLACE FUNCTION admin_save_inbound_enabled(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.inbound_enabled', 'false'::jsonb, 'FT-06: inbound webhooks are accepted only when this is true. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.inbound_enabled' FOR UPDATE;
  cur := public.inbound_overview_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('enabled', cur -> 'enabled');
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'integrations.inbound_enabled';
  after := public.inbound_overview_json();
  PERFORM public.log_audit_write('inbound_enabled_update', 'setting', 'integrations.inbound_enabled', before, jsonb_build_object('enabled', after -> 'enabled'), btrim(p_reason));
  RETURN after;
END
$$;

-- p_id is generated by the API (it is the AAD of the encrypted secret and the key in the URL). p_secret_enc NULL keeps the stored secret on an update.
CREATE OR REPLACE FUNCTION admin_save_inbound_source(p_id uuid, p_label text, p_secret_enc text, p_recipients uuid[], p_link_path text, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; cur public.inbound_sources; before jsonb; after jsonb; rec uuid[]; lp text := nullif(btrim(coalesce(p_link_path, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  IF cur.id IS NULL AND p_secret_enc IS NULL THEN errs := errs || public.reg_err_item('/secret', 'required', 'A secret is required.'); END IF;
  SELECT coalesce(array_agg(DISTINCT r), '{}') INTO rec FROM unnest(coalesce(p_recipients, '{}')) r;
  IF cardinality(rec) NOT BETWEEN 1 AND 20 OR cardinality(rec) <> cardinality(coalesce(p_recipients, '{}'))
     OR EXISTS (SELECT 1 FROM unnest(rec) r WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r AND u.status = 'active')) THEN
    errs := errs || public.reg_err_item('/recipients', 'invalid', '1 to 20 different active people.');
  END IF;
  IF lp IS NOT NULL AND (char_length(lp) > 200 OR lp !~ '^/[A-Za-z0-9/_.-]*$') THEN errs := errs || public.reg_err_item('/link_path', 'invalid', 'A path inside the app, starting with /.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.inbound_sources (id, label, secret_enc, recipients, link_path, active, created_by)
    VALUES (p_id, btrim(p_label), p_secret_enc, rec, lp, coalesce(p_active, true), public.app_actor());
    before := NULL;
  ELSE
    IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
    before := jsonb_build_object('label', cur.label, 'recipients', cur.recipients, 'link_path', cur.link_path, 'active', cur.active);
    UPDATE public.inbound_sources SET label = btrim(p_label), secret_enc = coalesce(p_secret_enc, secret_enc), recipients = rec, link_path = lp,
      active = coalesce(p_active, active), updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id;
  after := jsonb_build_object('label', cur.label, 'recipients', cur.recipients, 'link_path', cur.link_path, 'active', cur.active, 'secret_changed', p_secret_enc IS NOT NULL);
  PERFORM public.log_audit_write('inbound_source_save', 'inbound_source', p_id::text, before, after, btrim(p_reason));
  RETURN public.inbound_overview_json();
END
$$;

CREATE OR REPLACE FUNCTION admin_archive_inbound_source(p_id uuid, p_archived boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.inbound_sources;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.inbound_sources SET archived_at = CASE WHEN coalesce(p_archived, true) THEN coalesce(archived_at, now()) ELSE NULL END,
    active = CASE WHEN coalesce(p_archived, true) THEN false ELSE active END, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_source_archive', 'inbound_source', p_id::text, jsonb_build_object('archived', cur.archived_at IS NOT NULL),
    jsonb_build_object('archived', coalesce(p_archived, true)), btrim(p_reason));
  RETURN public.inbound_overview_json();
END
$$;

CREATE OR REPLACE FUNCTION admin_inbound_events(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(r ORDER BY r.created_at DESC) FROM (
    SELECT e.id, d.label AS source, e.status, e.reason, e.notified, e.created_at
      FROM public.inbound_events e JOIN public.inbound_sources d ON d.id = e.source_id
     ORDER BY e.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb);
END
$$;

-- Receive door 1: the encrypted secret of an active source, only while the switch is on and the lock is off. NULL for anything else (the caller answers 404).
CREATE OR REPLACE FUNCTION inbound_source_for_receive(p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s text;
BEGIN
  IF NOT public.inbound_enabled_now() THEN RETURN NULL; END IF;
  SELECT secret_enc INTO s FROM public.inbound_sources WHERE id = p_id AND active AND archived_at IS NULL;
  RETURN s;
END
$$;

-- Receive door 2: journal one call. 'accepted' also creates the in-app notice for each recipient (the title and message are the caller's text, clipped);
-- a delivery id seen before is a 'duplicate' and creates nothing. Rejections are journaled with a short reason. Journal rows older than 90 days are removed.
-- Returns the status. The notice kind `inbound_notice` is not an outbound event kind, so a notice never loops back out.
CREATE OR REPLACE FUNCTION inbound_note(p_id uuid, p_status text, p_reason text, p_delivery text, p_title text, p_message text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.inbound_sources; n int := 0; st text := p_status;
BEGIN
  IF NOT public.inbound_enabled_now() THEN RETURN 'off'; END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_id AND active AND archived_at IS NULL;
  IF NOT FOUND THEN RETURN 'off'; END IF;
  DELETE FROM public.inbound_events WHERE id IN (SELECT id FROM public.inbound_events WHERE created_at < now() - interval '90 days' LIMIT 100);
  IF st = 'accepted' THEN
    BEGIN
      INSERT INTO public.inbound_events (source_id, status, delivery_id, notified) VALUES (s.id, 'accepted', left(p_delivery, 100), 0);
    EXCEPTION WHEN unique_violation THEN
      st := 'duplicate';
    END;
    IF st = 'accepted' THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      SELECT u.id, 'in_app', 'inbound_notice', left(btrim(p_title), 200), left(btrim(coalesce(p_message, '')), 1000), s.link_path
        FROM public.users u WHERE u.id = ANY (s.recipients) AND u.status = 'active';
      GET DIAGNOSTICS n = ROW_COUNT;
      UPDATE public.inbound_events SET notified = n WHERE source_id = s.id AND delivery_id = left(p_delivery, 100) AND status = 'accepted';
      UPDATE public.inbound_sources SET last_received_at = now() WHERE id = s.id;
      RETURN 'accepted';
    END IF;
    INSERT INTO public.inbound_events (source_id, status, reason, delivery_id) VALUES (s.id, 'duplicate', 'replay', left(p_delivery, 100));
    RETURN 'duplicate';
  END IF;
  INSERT INTO public.inbound_events (source_id, status, reason, delivery_id) VALUES (s.id, 'rejected', left(coalesce(p_reason, 'rejected'), 60), left(p_delivery, 100));
  RETURN 'rejected';
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_enabled_now()', 'inbound_overview_json()', 'admin_inbound_overview()', 'admin_save_inbound_enabled(boolean,text,integer)',
    'admin_save_inbound_source(uuid,text,text,uuid[],text,boolean,text)', 'admin_archive_inbound_source(uuid,boolean,text)', 'admin_inbound_events(integer)',
    'inbound_source_for_receive(uuid)', 'inbound_note(uuid,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON inbound_sources, inbound_events TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_inbound_overview()', 'admin_save_inbound_enabled(boolean,text,integer)', 'admin_save_inbound_source(uuid,text,text,uuid[],text,boolean,text)',
      'admin_archive_inbound_source(uuid,boolean,text)', 'admin_inbound_events(integer)', 'inbound_source_for_receive(uuid)', 'inbound_note(uuid,text,text,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: sources are configuration (KEEP), events a log. data_reset_plan() is patched in place, idempotently.
-- Both tables are KEEP in a reset: SELECT and UPDATE only (UPDATE because LOCK ... IN SHARE MODE needs it), no DELETE.
GRANT SELECT, UPDATE ON inbound_sources, inbound_events TO pmis_reset_owner;
DO $$
DECLARE def text; n1 text := '''workflow_definitions'', '; n2 text := '''mail_outbox'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('inbound_sources' IN def) = 0 THEN
    IF position(n1 IN def) = 0 OR position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration or log list was not found'; END IF;
    def := replace(def, n1, n1 || '''inbound_sources'', ');
    def := replace(def, n2, n2 || '''inbound_events'', ');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('inbound_webhooks_applied', 'workflow', NULL, jsonb_build_object('setting', 'integrations.inbound_enabled', 'default', false),
        'FT-06 (migration 8050): inbound webhooks, off by default; an accepted call creates one in-app notice and nothing else.');
