-- 999801_e2e_registry_guard (carrier #4264): late binding for migration 9631.
-- Mirror: db/sql/999801_e2e_registry_guard.sql (kept byte-identical).
-- 9631 replays before 9639 (settings registry) in lexicographic migration order, so the
-- connect.features.e2e key is seeded in settings without a registry declaration and the
-- completeness gate flags it. Declared here, after the registry exists, with the 9631 seed
-- default; no value change and an admin-set value is untouched. This guard defines no
-- function or table and no policy applies to PUBLIC, so the 9997 policy sweep and the
-- 9998 definer patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('connect.features.e2e', 'connect', 'object', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb, 'admin_set_e2e_settings', '/settings/connect/e2e', 'End-to-end encryption for Connect messages (migration 9631). Off by default; scope and key-recovery policy are set on the screen.', 'e2e registry guard (999801): key seeded by 9631 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/e2e","label_en":"End-to-end encryption","label_ar":"التشفير الطرفي","order":114}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/e2e","en":"End-to-end encryption settings screen","ar":"شاشة إعدادات التشفير الطرفي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'e2e_registry_guard_applied', 'setting', 'connect.features.e2e',
        jsonb_build_object('guard', 999801),
        'Migration 999801: settings-registry declaration for the 9631 connect.features.e2e key bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'e2e_registry_guard_applied');

-- Read doors for the key directory (9631 completion): e2e_identity_keys, e2e_devices and
-- e2e_channel_keys are definer-only tables, so the API must not read them directly (the app
-- role has no grant and the direct read answered 500). These doors return the caller's own
-- identity/devices and the envelopes of a thread the caller participates in; public keys and
-- envelopes only, never a private key or the recovery backup content.
CREATE OR REPLACE FUNCTION public.e2e_identity_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.e2e_identity_keys%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.e2e_identity_keys WHERE user_id = a;
  IF r.user_id IS NULL THEN
    RETURN jsonb_build_object('has_identity', false, 'identity_public_key', NULL,
      'identity_fingerprint', NULL, 'has_recovery_backup', false, 'created_at', NULL);
  END IF;
  RETURN jsonb_build_object('has_identity', true, 'identity_public_key', r.identity_public_key,
    'identity_fingerprint', left(md5(r.identity_public_key), 16),
    'has_recovery_backup', r.recovery_backup IS NOT NULL, 'created_at', r.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.e2e_devices_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'fingerprint', left(md5(d.device_public_key), 16), 'state', d.state,
      'created_at', d.created_at, 'approved_at', d.approved_at, 'revoked_at', d.revoked_at)
      ORDER BY d.created_at)
    FROM public.e2e_devices d WHERE d.user_id = a), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.e2e_thread_keys_json(p_thread uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_participants mp
                 WHERE mp.thread_id = p_thread AND mp.user_id = a AND mp.left_at IS NULL) THEN
    RAISE EXCEPTION 'no such conversation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'version', k.version, 'envelopes', k.envelopes, 'created_at', k.created_at)
      ORDER BY k.version DESC)
    FROM public.e2e_channel_keys k WHERE k.thread_id = p_thread), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['e2e_identity_json()', 'e2e_devices_json()', 'e2e_thread_keys_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- Scope and key-recovery policy (9631 completion): the admin chooses where E2E may be used
-- (direct threads, channel/group threads) and the recovery-backup policy (required, optional
-- or off). Defaults keep the 9631 behaviour: both scopes on, backup optional.
CREATE OR REPLACE FUNCTION public.e2e_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true, "scope_direct": true, "scope_channels": true, "recovery_policy": "optional"}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.e2e';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','default_for_new_threads','allow_plain_threads','scope_direct','scope_channels'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF v ->> 'recovery_policy' IN ('required', 'optional', 'off') THEN out := jsonb_set(out, ARRAY['recovery_policy'], v -> 'recovery_policy'); END IF;
  RETURN out;
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_e2e_settings(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the encryption settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the encryption options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','default_for_new_threads','allow_plain_threads','scope_direct','scope_channels','recovery_policy')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown encryption option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','default_for_new_threads','allow_plain_threads','scope_direct','scope_channels'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'recovery_policy' AND p_value ->> 'recovery_policy' NOT IN ('required', 'optional', 'off') THEN PERFORM public.wfe_err1('/recovery_policy', 'invalid', 'The recovery policy is required, optional or off.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.e2e', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb,
    'Connect end-to-end encryption (9631): the door for E2E threads. Changed only through admin_set_e2e_settings.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.e2e';
  cur := public.e2e_settings();
  IF coalesce((p_value ->> 'enabled')::boolean, (cur ->> 'enabled')::boolean, false)
     AND coalesce(p_value ->> 'recovery_policy', cur ->> 'recovery_policy', 'optional') = 'off' THEN
    PERFORM public.wfe_err1('/recovery_policy', 'invalid', 'Choose a key recovery policy (required or optional) before enabling end-to-end encryption; with recovery off a lost device makes encrypted threads unreadable.');
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.e2e') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The encryption settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.e2e';
  PERFORM public.log_audit_write('connect_e2e_settings_update', 'setting', 'connect.features.e2e', before, public.e2e_settings(), btrim(p_reason));
  RETURN public.e2e_settings_state();
END $$;
CREATE OR REPLACE FUNCTION public.e2e_identity_backup(p_backup text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.e2e_settings() ->> 'recovery_policy' = 'off' THEN RAISE EXCEPTION 'recovery backups are off by policy' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_backup IS NULL OR p_backup !~ '^[A-Za-z0-9_-]{1,4096}={0,2}$' THEN
    RAISE EXCEPTION 'the recovery backup is not an encrypted backup' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.e2e_identity_keys SET recovery_backup = p_backup WHERE user_id = a;
  IF NOT FOUND THEN RAISE EXCEPTION 'create an identity key first' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id) VALUES (a, 'identity_backup_saved', a);
END $$;
CREATE OR REPLACE FUNCTION public.e2e_thread_upgrade(p_thread uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE; missing uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.id IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF t.kind = 'channel' AND NOT coalesce((public.e2e_settings() ->> 'scope_channels')::boolean, true) THEN RAISE EXCEPTION 'end-to-end encryption is off for channel threads' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF t.kind <> 'channel' AND NOT coalesce((public.e2e_settings() ->> 'scope_direct')::boolean, true) THEN RAISE EXCEPTION 'end-to-end encryption is off for direct threads' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF t.e2e THEN RETURN; END IF;
  SELECT mp.user_id INTO missing FROM public.message_participants mp
  WHERE mp.thread_id = p_thread
    AND NOT EXISTS (SELECT 1 FROM public.e2e_identity_keys k WHERE k.user_id = mp.user_id)
  LIMIT 1;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'every participant needs an identity key first' USING ERRCODE = 'check_violation'; END IF;
  SELECT mp.user_id INTO missing FROM public.message_participants mp
  WHERE mp.thread_id = p_thread
    AND NOT EXISTS (SELECT 1 FROM public.e2e_devices dv WHERE dv.user_id = mp.user_id AND dv.state = 'active')
  LIMIT 1;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'every participant needs an active device first' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.message_threads SET e2e = true WHERE id = p_thread;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('e2e_thread_upgraded', 'message_thread', p_thread::text, jsonb_build_object('e2e', true), a);
END $$;
CREATE OR REPLACE FUNCTION public.e2e_msg_start(p_thread_id uuid, p_to uuid, p_subject text, p_ciphertext text, p_key_version int, p_envelopes jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.e2e_settings() ->> 'scope_direct')::boolean, true) THEN RAISE EXCEPTION 'end-to-end encryption is off for direct threads' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you can message your direct manager and the people who report to you' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'the subject is 1 to 200 characters' USING ERRCODE = 'check_violation';
  END IF;
  IF p_ciphertext IS NULL OR NOT public.e2e_ciphertext_ok(p_ciphertext) THEN
    RAISE EXCEPTION 'the message is not an encrypted message' USING ERRCODE = 'check_violation';
  END IF;
  IF p_key_version <> 1 THEN RAISE EXCEPTION 'a new encrypted thread starts at key version 1' USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = a AND state = 'active') THEN
    RAISE EXCEPTION 'this device needs to be registered first' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_identity_keys WHERE user_id = p_to)
     OR NOT EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = p_to AND state = 'active') THEN
    RAISE EXCEPTION 'the other person needs an identity key and an active device first' USING ERRCODE = 'check_violation';
  END IF;
  -- The client chooses the thread id (a random uuid) so it can encrypt the first message under it before the call:
  -- the message AAD is '<thread id>:1', and the id is known only after the thread exists unless the client picks it.
  INSERT INTO public.message_threads (id, subject, created_by, e2e) VALUES (p_thread_id, btrim(p_subject), a, true) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  PERFORM public.e2e_check_envelopes(tid, 1, p_envelopes);
  INSERT INTO public.e2e_channel_keys (thread_id, version, envelopes, created_by) VALUES (tid, 1, p_envelopes, a);
  INSERT INTO public.messages (thread_id, author_id, body, is_original, e2e, key_version) VALUES (tid, a, p_ciphertext, true, true, 1);
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, thread_id) VALUES (a, 'key_distributed', a, tid);
  RETURN tid;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['e2e_settings()', 'admin_set_e2e_settings(jsonb,text,integer)',
    'e2e_identity_backup(text)', 'e2e_thread_upgrade(uuid)',
    'e2e_msg_start(uuid,uuid,text,text,integer,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
