-- 999990_channel_test_connection_gate: Test Connection before Enable for the
-- messenger channels (WhatsApp, SMS, Telegram and admin-defined custom_*
-- channels), on the merged activation pattern (framework/activation.ts Smoke
-- Test Gate: a fresh, green provider test, 24 h by default, before Enable).
-- Mirror: db/sql/999990_channel_test_connection_gate.sql (kept byte-identical).
--
-- Before this migration a channel could be turned on with no successful test
-- (admin_save_outbound_channel only required a key and a sender), and the only
-- test (admin_outbound_test, a queued test message to a destination) refused
-- while the channel was off -- so enabling necessarily came before testing.
-- Now:
--   * POST /settings/integrations/outbound/channels/:key/test-connection sends
--     one test message through the real adapter of the SAVED configuration
--     while the channel is off (the master switch is not involved; nothing is
--     queued). The sealed secret is decrypted only inside the API service and
--     never returned, logged or audited; the recipient is not audited either.
--   * The result is recorded on the channel row (last_test_status/at/detail)
--     together with a fingerprint of the exact configuration that was tested
--     (provider, sender, sealed secret, templates, retry, custom definition).
--   * Enabling (admin_save_outbound_channel_gated, the door the API now calls)
--     is refused unless the last test succeeded within 24 hours AND its
--     fingerprint equals the fingerprint of the configuration being enabled.
--     Any configuration change therefore invalidates the recorded success
--     until a fresh test passes. A no-op save of an already-enabled channel
--     with an unchanged configuration stays allowed.
--   * A trigger enforces the same gate on every other write path (direct SQL,
--     future doors): an INSERT or UPDATE that turns a channel on, or changes
--     the configuration of an enabled channel, needs the fresh matching test.
--   * The mock channel is exempt: it is the in-process test double, has no
--     provider and no secret.
--   * Channels already enabled when this migration lands stay enabled; the
--     gate applies to the next enable or configuration change.
-- No permission, role or grant widens: the new doors are admin.settings with
-- a reason, like the existing channel doors, and every test is audited
-- (outbound_channel_test) without secret or recipient.

ALTER TABLE outbound_channels ADD COLUMN IF NOT EXISTS last_test_status text
  CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'failed'));
ALTER TABLE outbound_channels ADD COLUMN IF NOT EXISTS last_test_at timestamptz;
ALTER TABLE outbound_channels ADD COLUMN IF NOT EXISTS last_test_detail text;
ALTER TABLE outbound_channels ADD COLUMN IF NOT EXISTS test_fingerprint text;

-- The fingerprint of one channel configuration. The sealed secret participates
-- as ciphertext, so replacing the key (even with the same value, re-sealed)
-- changes the fingerprint and invalidates a recorded test: the safe direction.
CREATE OR REPLACE FUNCTION outbound_channel_fingerprint(
  p_channel text, p_provider text, p_sender text, p_secret_enc text,
  p_templates jsonb, p_max_attempts integer, p_backoff integer[], p_definition jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT md5(jsonb_build_object(
    'channel', p_channel, 'provider', coalesce(p_provider, 'default'),
    'sender', coalesce(p_sender, ''), 'secret_enc', p_secret_enc,
    'templates', coalesce(p_templates, '{}'::jsonb),
    'max_attempts', p_max_attempts, 'backoff_minutes', to_jsonb(p_backoff),
    'definition', coalesce(p_definition, '{}'::jsonb))::text)
$$;

CREATE OR REPLACE FUNCTION outbound_channel_row_fingerprint(c public.outbound_channels)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT public.outbound_channel_fingerprint(c.channel, c.provider, c.sender,
    c.secret_enc, c.templates, c.max_attempts, c.backoff_minutes, c.definition)
$$;

-- Defence in depth on every write path, not only the settings door.
CREATE OR REPLACE FUNCTION outbound_channels_test_gate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE fp text;
BEGIN
  IF NEW.enabled AND NEW.channel <> 'mock'
     AND (TG_OP = 'INSERT' OR NOT OLD.enabled
          OR public.outbound_channel_row_fingerprint(NEW)
             IS DISTINCT FROM public.outbound_channel_row_fingerprint(OLD)) THEN
    fp := public.outbound_channel_row_fingerprint(NEW);
    IF NEW.last_test_status IS DISTINCT FROM 'ok'
       OR NEW.last_test_at IS NULL
       OR NEW.last_test_at <= now() - interval '24 hours'
       OR NEW.test_fingerprint IS DISTINCT FROM fp THEN
      RAISE EXCEPTION 'channel %: run Test Connection on the saved configuration and let it pass before enabling', NEW.channel
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS outbound_channels_test_gate ON outbound_channels;
CREATE TRIGGER outbound_channels_test_gate
  BEFORE INSERT OR UPDATE ON outbound_channels
  FOR EACH ROW EXECUTE FUNCTION outbound_channels_test_gate();

-- What the API service needs to run one test send of the saved configuration
-- while the channel is off. Admin door; the sealed secret goes to the service
-- only (decrypted there, never returned to the client), exactly like the
-- worker claim door. The fingerprint binds the recorded result to this exact
-- configuration.
CREATE OR REPLACE FUNCTION admin_outbound_channel_test_target(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'channel', cur.channel, 'enabled', cur.enabled, 'provider', cur.provider,
    'sender', cur.sender, 'secret_enc', cur.secret_enc, 'templates', cur.templates,
    'definition', cur.definition, 'max_attempts', cur.max_attempts,
    'backoff_minutes', to_jsonb(cur.backoff_minutes),
    'fingerprint', public.outbound_channel_row_fingerprint(cur));
END $$;

-- Record one test result. If the configuration changed while the test was
-- running, the result is stale: it is audited as such and does not become the
-- channel's last test, so it can never enable a configuration it did not test.
CREATE OR REPLACE FUNCTION admin_record_outbound_channel_test(
  p_key text, p_ok boolean, p_detail text, p_fingerprint text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels; fp text; detail text := left(coalesce(p_detail, ''), 300);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  fp := public.outbound_channel_row_fingerprint(cur);
  IF p_fingerprint IS DISTINCT FROM fp THEN
    PERFORM public.log_audit_write('outbound_channel_test', 'outbound_channel', p_key,
      jsonb_build_object('last_test_status', cur.last_test_status, 'last_test_at', cur.last_test_at),
      jsonb_build_object('status', 'stale', 'detail', 'The configuration changed during the test.'),
      btrim(p_reason));
    RETURN public.outbound_channels_json() || jsonb_build_object('stale', true);
  END IF;
  UPDATE public.outbound_channels
     SET last_test_status = CASE WHEN coalesce(p_ok, false) THEN 'ok' ELSE 'failed' END,
         last_test_at = clock_timestamp(), last_test_detail = detail,
         test_fingerprint = fp
   WHERE channel = p_key;
  PERFORM public.log_audit_write('outbound_channel_test', 'outbound_channel', p_key,
    jsonb_build_object('last_test_status', cur.last_test_status, 'last_test_at', cur.last_test_at),
    jsonb_build_object('status', CASE WHEN coalesce(p_ok, false) THEN 'ok' ELSE 'failed' END,
                       'detail', detail),
    btrim(p_reason));
  RETURN public.outbound_channels_json() || jsonb_build_object('stale', false);
END $$;

-- The settings save door with the gate: same signature and behaviour as
-- admin_save_outbound_channel, plus the refusal to enable (or to change the
-- configuration of an enabled channel) without a fresh successful test of
-- exactly the configuration being saved. The refusal is a validation error
-- the settings screen can show, not a database exception.
CREATE OR REPLACE FUNCTION admin_save_outbound_channel_gated(
  p_key text, p_enabled boolean, p_provider text, p_sender text, p_secret_enc text,
  p_clear_key boolean, p_templates jsonb, p_max_attempts integer, p_backoff integer[],
  p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels; proposed text; current_fp text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key;
  IF FOUND AND coalesce(p_enabled, false) AND p_key <> 'mock' THEN
    current_fp := public.outbound_channel_row_fingerprint(cur);
    proposed := public.outbound_channel_fingerprint(p_key, p_provider,
      btrim(coalesce(p_sender, '')),
      CASE WHEN coalesce(p_clear_key, false) THEN NULL
           ELSE coalesce(p_secret_enc, cur.secret_enc) END,
      coalesce(p_templates, '{}'::jsonb), p_max_attempts, p_backoff, cur.definition);
    IF NOT (cur.enabled AND proposed = current_fp)
       AND NOT coalesce(cur.last_test_status = 'ok'
                AND cur.last_test_at > now() - interval '24 hours'
                AND cur.test_fingerprint = proposed, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/enabled', 'test_required',
          'Run Test Connection on the saved configuration and let it pass before turning the channel on. Any configuration change needs a fresh test.'))));
    END IF;
  END IF;
  RETURN public.admin_save_outbound_channel(p_key, p_enabled, p_provider, p_sender,
    p_secret_enc, p_clear_key, p_templates, p_max_attempts, p_backoff, p_reason, p_version);
END $$;

-- The channels list also shows the last test (status, time, detail) and
-- whether it is fresh for the current configuration. Patched in place from
-- the stored definition, asserted, idempotent: a later shape of the function
-- fails this migration loudly instead of being silently replaced.
DO $$
DECLARE def text; n text := '''version'', c.version,'; cnt int;
BEGIN
  def := pg_get_functiondef('public.outbound_channels_json()'::regprocedure);
  IF position('last_test_status' IN def) = 0 THEN
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN
      RAISE EXCEPTION 'outbound_channels_json: the version fragment is there % times, expected 1', cnt;
    END IF;
    def := replace(def, n, n
      || ' ''last_test_status'', c.last_test_status, ''last_test_at'', c.last_test_at,'
      || ' ''last_test_detail'', c.last_test_detail,'
      || ' ''test_fresh'', coalesce(c.last_test_status = ''ok'''
      || ' AND c.last_test_at > now() - interval ''24 hours'''
      || ' AND c.test_fingerprint = public.outbound_channel_row_fingerprint(c), false),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'outbound_channel_fingerprint(text,text,text,text,jsonb,integer,integer[],jsonb)',
    'outbound_channel_row_fingerprint(public.outbound_channels)',
    'outbound_channels_test_gate()',
    'admin_outbound_channel_test_target(text)',
    'admin_record_outbound_channel_test(text,boolean,text,text,text)',
    'admin_save_outbound_channel_gated(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'admin_outbound_channel_test_target(text)',
      'admin_record_outbound_channel_test(text,boolean,text,text,text)',
      'admin_save_outbound_channel_gated(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    -- The test state is readable like the other non-secret channel columns;
    -- secret_enc and test_fingerprint stay definer-only.
    GRANT SELECT (last_test_status, last_test_at, last_test_detail)
      ON outbound_channels TO pmis_app;
  END IF;
END $$;
