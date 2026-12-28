-- 9631_connect_e2e: end-to-end encryption for Connect 1:1 messages (audit gap #7; design docs/spec/connect-e2e-trust-model.md, adopted 2026-12-10, PR #3806).
-- Mirror: db/sql/9631_connect_e2e.sql (kept identical to prisma/migrations/9631_connect_e2e/migration.sql).
--
-- The server is a relay and a key directory, never a reader. Everything new is OFF until connect.features.e2e is turned on; while it is off, every door
-- below refuses. A thread upgrades to E2E from its settings by any participant while the door is on; the upgrade is one-way, a plain thread stays plain
-- while allow_plain_threads, and default_for_new_threads only preselects the upgrade prompt. Per conversation opt-in (not global on): each thread opts
-- in on its own, so a plain thread never becomes encrypted behind its participants' backs.
--   1. The guarded setting connect.features.e2e {enabled, default_for_new_threads, allow_plain_threads} through the full settings door (edit right,
--      all regions, reason, step-up, If-Match, audit), following messaging.reactions (8067).
--   2. The key directory: e2e_identity_keys (one Ed25519 identity public key per person, plus the encrypted recovery backup), e2e_devices (one
--      X25519 + Ed25519 device key pair per device with its identity-signed certificate, pending/active/revoked), e2e_channel_keys (one AES-256-GCM
--      channel key per thread version, as per-device envelopes only), e2e_directory_log (every directory write, for the swap audit). No private key is
--      ever stored here, and no door ever takes or returns one: the API only ever sees public keys, certificates and envelopes.
--   3. The doors: e2e_identity_create / e2e_identity_backup / e2e_device_register / e2e_device_approve / e2e_device_revoke / e2e_thread_upgrade /
--      e2e_key_distribute / e2e_msg_start / e2e_msg_reply / e2e_directory_json. The plain msg_reply refuses an encrypted thread (patched in place);
--      message rows gain e2e + key_version and body carries the ciphertext when set (base64url nonce + AES-GCM ciphertext, so the body check allows
--      32768 characters for encrypted rows while plain rows stay at 5000, and the pin system line / tombstone exemptions of 8069 stay).
--   4. What degrades in an E2E thread (shown in the UI before a thread upgrades): server search does not see the content, notification text carries no
--      content, link previews and server moderation do not apply, and a new member sees only the current key version. Read receipts and presence are
--      metadata and work unchanged. There is no content escrow: compliance export is a participant-side export only.
-- Additive. No new permission key, role or grant. The four tables are KEEP in the data reset, like their messages siblings (identity data, never
-- deleted by a reset).

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.e2e', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb,
  'Connect end-to-end encryption (9631): the door for E2E threads. Changed only through admin_set_e2e_settings.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_e2e ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_e2e_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_e2e_delete ON public.settings;
CREATE TRIGGER b_settings_connect_e2e BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.e2e') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_e2e_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.e2e' OR NEW.key = 'connect.features.e2e') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_e2e_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.e2e') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.e2e_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.e2e';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','default_for_new_threads','allow_plain_threads'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.e2e_settings_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.e2e_settings() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.e2e_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; u jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.e2e';
  IF s.updated_by IS NOT NULL THEN
    SELECT jsonb_build_object('id', u2.id::text, 'display_name', u2.display_name, 'employee_id', trim(u2.employee_id))
    INTO u FROM public.users u2 WHERE u2.id = s.updated_by;
  END IF;
  RETURN public.e2e_settings() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(u, 'null'::jsonb),
    'version', public.settings_etag('connect.features.e2e'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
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
      WHERE kk NOT IN ('enabled','default_for_new_threads','allow_plain_threads')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown encryption option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','default_for_new_threads','allow_plain_threads'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.e2e', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb,
    'Connect end-to-end encryption (9631): the door for E2E threads. Changed only through admin_set_e2e_settings.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.e2e';
  cur := public.e2e_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.e2e') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The encryption settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.e2e';
  PERFORM public.log_audit_write('connect_e2e_settings_update', 'setting', 'connect.features.e2e', before, public.e2e_settings(), btrim(p_reason));
  RETURN public.e2e_settings_state();
END $$;

-- 2. The thread and message flags. Plain rows keep the 5000-character body; an encrypted row carries base64url (nonce + AES-GCM
-- ciphertext + tag), so its bound is 32768 characters, enough for a 5000-character message in any script. key_version is set exactly
-- when the row is encrypted.
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS e2e boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS e2e boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS key_version integer;
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.messages'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%5000%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.messages DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.messages'::regclass AND conname = 'messages_body_check') THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_body_check CHECK (
      (NOT e2e AND char_length(body) <= 5000 AND (system_kind IS NOT NULL OR deleted_at IS NOT NULL OR char_length(btrim(body)) >= 1))
      OR (e2e AND char_length(body) <= 32768 AND char_length(btrim(body)) >= 1));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.messages'::regclass AND conname = 'messages_e2e_version_check') THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_e2e_version_check CHECK (
      (e2e AND key_version IS NOT NULL) OR (NOT e2e AND key_version IS NULL));
  END IF;
END $$;

-- 3. The key directory. Public keys, certificates and per-device envelopes only: no private key is ever stored, and no door below
-- takes or returns one. The recovery backup is the identity private key encrypted on the client with the recovery code; the server
-- cannot read it.
CREATE TABLE public.e2e_identity_keys (
  user_id uuid NOT NULL PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  identity_public_key text NOT NULL CHECK (length(rtrim(identity_public_key, '=')) BETWEEN 40 AND 512 AND identity_public_key ~ '^[A-Za-z0-9_-]+={0,2}$'),
  recovery_backup text CHECK (recovery_backup IS NULL OR (length(rtrim(recovery_backup, '=')) BETWEEN 1 AND 4096 AND recovery_backup ~ '^[A-Za-z0-9_-]+={0,2}$')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.e2e_devices (
  id uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_public_key text NOT NULL CHECK (length(rtrim(device_public_key, '=')) BETWEEN 40 AND 512 AND device_public_key ~ '^[A-Za-z0-9_-]+={0,2}$'),
  device_signing_public_key text NOT NULL CHECK (length(rtrim(device_signing_public_key, '=')) BETWEEN 40 AND 512 AND device_signing_public_key ~ '^[A-Za-z0-9_-]+={0,2}$'),
  certificate text NOT NULL CHECK (length(certificate) BETWEEN 40 AND 1024 AND certificate ~ '^[A-Za-z0-9_-]+={0,2}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (user_id, device_public_key)
);
CREATE INDEX e2e_devices_user_idx ON public.e2e_devices (user_id);
CREATE TABLE public.e2e_channel_keys (
  thread_id uuid NOT NULL REFERENCES public.message_threads (id) ON DELETE CASCADE,
  version int NOT NULL CHECK (version >= 1),
  envelopes jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(envelopes) = 'object'),
  created_by uuid NOT NULL REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, version)
);
CREATE TABLE public.e2e_directory_log (
  id bigint NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES public.users (id),
  action text NOT NULL CHECK (action IN ('identity_created','identity_backup_saved','identity_deleted','device_registered','device_approved','device_revoked','key_distributed','thread_upgraded','settings_changed')),
  subject_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  key_fingerprint text CHECK (key_fingerprint IS NULL OR key_fingerprint ~ '^[0-9a-f]{64}$'),
  thread_id uuid REFERENCES public.message_threads (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX e2e_directory_log_actor_idx ON public.e2e_directory_log (actor_id, created_at);
CREATE INDEX e2e_directory_log_thread_idx ON public.e2e_directory_log (thread_id, created_at);

-- Row-level security: the app reads only its own directory rows and the envelopes of its own threads; writes go through the doors.
ALTER TABLE public.e2e_identity_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.e2e_identity_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.e2e_identity_keys FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (
  public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.e2e_identity_keys FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.e2e_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.e2e_devices FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.e2e_devices FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (
  public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.e2e_devices FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.e2e_channel_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.e2e_channel_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.e2e_channel_keys FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (
  public.app_is_seeding() OR public.msg_is_participant(thread_id));
CREATE POLICY rls_seed_write ON public.e2e_channel_keys FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.e2e_directory_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.e2e_directory_log FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.e2e_directory_log FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (
  public.app_is_seeding() OR actor_id = public.app_actor() OR public.app_actor_is_system_admin());
CREATE POLICY rls_seed_write ON public.e2e_directory_log FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

GRANT SELECT, INSERT, UPDATE ON public.e2e_identity_keys, public.e2e_devices, public.e2e_channel_keys, public.e2e_directory_log TO pmis_definer;
-- The SECURITY DEFINER doors write these tables as pmis_definer; FORCE RLS would
-- otherwise refuse every door write (the seed policy only opens for the migrator).
CREATE POLICY rls_definer ON public.e2e_identity_keys TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);
CREATE POLICY rls_definer ON public.e2e_devices TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);
CREATE POLICY rls_definer ON public.e2e_channel_keys TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);
CREATE POLICY rls_definer ON public.e2e_directory_log TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);

-- The pinned fingerprint of a public key: full SHA-256 hex (never a truncated
-- MD5 -- a 64-bit fingerprint is collision-searchable and the pin is the trust
-- anchor a client compares before encrypting to a person).
CREATE OR REPLACE FUNCTION public.e2e_fingerprint(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
$$;

-- One outbox emit helper for E2E: IDs and fingerprints only, deduped by the
-- directory-log row that records the write, can_execute always false. Events
-- travel the one automation_event_outbox; there is no second queue or ledger.
CREATE OR REPLACE FUNCTION public.e2e_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN; END IF;
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (p_dedupe, 'connect_e2e', p_event,
          coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('can_execute', false),
          'connect_e2e:' || p_dedupe)
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

-- 4. Internal checks (called only from the SECURITY DEFINER doors below; no EXECUTE grant to the app).
-- Length bounds are length() checks, never regex repetitions: PostgreSQL ARE rejects a repetition count above 255.
CREATE OR REPLACE FUNCTION public.e2e_key_ok(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT length(rtrim(p_key, '=')) BETWEEN 40 AND 512 AND p_key ~ '^[A-Za-z0-9_-]+={0,2}$' $$;

CREATE OR REPLACE FUNCTION public.e2e_ciphertext_ok(p_ciphertext text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT length(rtrim(p_ciphertext, '=')) BETWEEN 1 AND 32768 AND p_ciphertext ~ '^[A-Za-z0-9_-]+={0,2}$' $$;

-- The envelopes of one channel-key version must cover every active device of every participant, and nothing else: a device left out
-- could never read the thread, and an extra envelope would hand the key to a device that must not have it.
CREATE OR REPLACE FUNCTION public.e2e_check_envelopes(p_thread uuid, p_version int, p_envelopes jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE want uuid[]; got uuid[]; k text; env jsonb;
BEGIN
  IF p_version <> coalesce((SELECT max(version) FROM public.e2e_channel_keys WHERE thread_id = p_thread), 0) + 1 THEN
    RAISE EXCEPTION 'the channel key version must be %', coalesce((SELECT max(version) FROM public.e2e_channel_keys WHERE thread_id = p_thread), 0) + 1 USING ERRCODE = 'check_violation';
  END IF;
  IF p_envelopes IS NULL OR jsonb_typeof(p_envelopes) <> 'object' THEN
    RAISE EXCEPTION 'envelopes must be an object of one envelope per device' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_envelopes)) < 1 OR (SELECT count(*) FROM jsonb_object_keys(p_envelopes)) > 200 THEN
    RAISE EXCEPTION 'one envelope per active device, at most 200' USING ERRCODE = 'check_violation';
  END IF;
  SELECT array_agg(dv.id ORDER BY dv.id) INTO want FROM public.e2e_devices dv
    JOIN public.message_participants mp ON mp.user_id = dv.user_id
    WHERE mp.thread_id = p_thread AND dv.state = 'active';
  FOR k IN SELECT kk FROM jsonb_object_keys(p_envelopes) kk LOOP
    IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'an envelope key is a device id' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  SELECT array_agg((kk)::uuid ORDER BY (kk)::uuid) INTO got FROM jsonb_object_keys(p_envelopes) kk;
  IF want IS DISTINCT FROM got THEN
    RAISE EXCEPTION 'envelopes must cover every active device of every participant' USING ERRCODE = 'check_violation';
  END IF;
  FOR k IN SELECT kk FROM jsonb_object_keys(p_envelopes) kk LOOP
    env := p_envelopes -> k;
    IF jsonb_typeof(env) <> 'object' THEN RAISE EXCEPTION 'an envelope is an object' USING ERRCODE = 'check_violation'; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(env) o WHERE o NOT IN ('epk','nonce','wrapped')) > 0 THEN
      RAISE EXCEPTION 'an envelope holds epk, nonce and wrapped only' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (env ? 'epk' AND env ? 'nonce' AND env ? 'wrapped') THEN RAISE EXCEPTION 'an envelope holds epk, nonce and wrapped' USING ERRCODE = 'check_violation'; END IF;
    IF jsonb_typeof(env -> 'epk') <> 'string' OR length(env ->> 'epk') NOT BETWEEN 40 AND 128
       OR jsonb_typeof(env -> 'nonce') <> 'string' OR length(env ->> 'nonce') NOT BETWEEN 16 AND 32
       OR jsonb_typeof(env -> 'wrapped') <> 'string' OR length(env ->> 'wrapped') NOT BETWEEN 40 AND 128 THEN
      RAISE EXCEPTION 'an envelope field is the wrong shape' USING ERRCODE = 'check_violation';
    END IF;
    IF (env ->> 'epk') !~ '^[A-Za-z0-9_-]+={0,2}$' OR (env ->> 'nonce') !~ '^[A-Za-z0-9_-]+={0,2}$' OR (env ->> 'wrapped') !~ '^[A-Za-z0-9_-]+={0,2}$' THEN
      RAISE EXCEPTION 'an envelope field is not base64url' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
END $$;

-- 5. The doors. Every door refuses while the setting is off; none touches message content, and none takes or returns a private key.
-- Create my identity key (Ed25519 public key). Idempotent for the same key; a different key is refused (an identity change is a
-- client-side warning flow, not a silent server overwrite).
CREATE OR REPLACE FUNCTION public.e2e_identity_create(p_identity_public_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); cur text; log_id bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_identity_public_key IS NULL OR NOT public.e2e_key_ok(p_identity_public_key) THEN
    RAISE EXCEPTION 'the identity public key is not a public key' USING ERRCODE = 'check_violation';
  END IF;
  SELECT identity_public_key INTO cur FROM public.e2e_identity_keys WHERE user_id = a;
  IF cur IS NOT NULL THEN
    IF cur = p_identity_public_key THEN RETURN; END IF;
    RAISE EXCEPTION 'this person already has an identity key' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.e2e_identity_keys (user_id, identity_public_key) VALUES (a, p_identity_public_key);
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, key_fingerprint)
  VALUES (a, 'identity_created', a, public.e2e_fingerprint(p_identity_public_key)) RETURNING id INTO log_id;
  PERFORM public.e2e_emit('e2e_identity_created',
    jsonb_build_object('user_id', a, 'identity_fingerprint', public.e2e_fingerprint(p_identity_public_key)),
    'e2e-log:' || log_id::text);
END $$;

-- Store the recovery backup: the identity private key encrypted on the client with the recovery code. The server cannot read it.
CREATE OR REPLACE FUNCTION public.e2e_identity_backup(p_backup text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_backup IS NULL OR length(rtrim(p_backup, '=')) NOT BETWEEN 1 AND 4096 OR p_backup !~ '^[A-Za-z0-9_-]+={0,2}$' THEN
    RAISE EXCEPTION 'the recovery backup is not an encrypted backup' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.e2e_identity_keys SET recovery_backup = p_backup WHERE user_id = a;
  IF NOT FOUND THEN RAISE EXCEPTION 'create an identity key first' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id) VALUES (a, 'identity_backup_saved', a);
END $$;

-- Register one of my devices (X25519 public key + Ed25519 signing public key + the identity-signed certificate). The first device,
-- or the first after every device was revoked, self-certifies; any later device is pending until an active device approves it.
CREATE OR REPLACE FUNCTION public.e2e_device_register(p_device_public_key text, p_device_signing_public_key text, p_certificate text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); did uuid; st text; log_id bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_identity_keys WHERE user_id = a) THEN
    RAISE EXCEPTION 'create an identity key first' USING ERRCODE = 'check_violation';
  END IF;
  IF p_device_public_key IS NULL OR NOT public.e2e_key_ok(p_device_public_key)
     OR p_device_signing_public_key IS NULL OR NOT public.e2e_key_ok(p_device_signing_public_key)
     OR p_certificate IS NULL OR length(p_certificate) NOT BETWEEN 40 AND 1024
     OR p_certificate !~ '^[A-Za-z0-9_-]+={0,2}$' THEN
    RAISE EXCEPTION 'the device keys or the certificate are not shaped right' USING ERRCODE = 'check_violation';
  END IF;
  st := CASE WHEN EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = a AND state = 'active') THEN 'pending' ELSE 'active' END;
  INSERT INTO public.e2e_devices (user_id, device_public_key, device_signing_public_key, certificate, state, approved_at)
  VALUES (a, p_device_public_key, p_device_signing_public_key, p_certificate, st, CASE WHEN st = 'active' THEN now() ELSE NULL END)
  ON CONFLICT (user_id, device_public_key) DO NOTHING RETURNING id INTO did;
  IF did IS NULL THEN RAISE EXCEPTION 'this device is already registered' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, key_fingerprint)
  VALUES (a, 'device_registered', a, public.e2e_fingerprint(p_device_public_key)) RETURNING id INTO log_id;
  PERFORM public.e2e_emit('e2e_device_registered',
    jsonb_build_object('user_id', a, 'device_id', did, 'state', st,
      'device_fingerprint', public.e2e_fingerprint(p_device_public_key)),
    'e2e-log:' || log_id::text);
  RETURN did;
END $$;

-- Approve one of my pending devices, from an active device of mine. Approving is idempotent.
CREATE OR REPLACE FUNCTION public.e2e_device_approve(p_device uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d public.e2e_devices%ROWTYPE; log_id bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.e2e_devices WHERE id = p_device;
  IF d.id IS NULL THEN RAISE EXCEPTION 'unknown device' USING ERRCODE = 'check_violation'; END IF;
  IF d.user_id <> a THEN RAISE EXCEPTION 'a device is approved by its own owner' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.state = 'active' THEN RETURN; END IF;
  IF d.state <> 'pending' THEN RAISE EXCEPTION 'only a pending device can be approved' USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = a AND state = 'active' AND id <> p_device) THEN
    RAISE EXCEPTION 'approve from a device that is already active' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.e2e_devices SET state = 'active', approved_at = now() WHERE id = p_device;
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, key_fingerprint)
  VALUES (a, 'device_approved', a, public.e2e_fingerprint(d.device_public_key)) RETURNING id INTO log_id;
  PERFORM public.e2e_emit('e2e_device_approved',
    jsonb_build_object('user_id', a, 'device_id', d.id,
      'device_fingerprint', public.e2e_fingerprint(d.device_public_key)),
    'e2e-log:' || log_id::text);
END $$;

-- Revoke one of my devices. It stops receiving new envelopes at once; the thread keys rotate next (the client prompts for it).
-- Revoking is idempotent.
CREATE OR REPLACE FUNCTION public.e2e_device_revoke(p_device uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d public.e2e_devices%ROWTYPE; log_id bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.e2e_devices WHERE id = p_device;
  IF d.id IS NULL THEN RAISE EXCEPTION 'unknown device' USING ERRCODE = 'check_violation'; END IF;
  IF d.user_id <> a THEN RAISE EXCEPTION 'a device is revoked by its own owner' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.state = 'revoked' THEN RETURN; END IF;
  UPDATE public.e2e_devices SET state = 'revoked', revoked_at = now() WHERE id = p_device;
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, key_fingerprint)
  VALUES (a, 'device_revoked', a, public.e2e_fingerprint(d.device_public_key)) RETURNING id INTO log_id;
  PERFORM public.e2e_emit('e2e_device_revoked',
    jsonb_build_object('user_id', a, 'device_id', d.id,
      'device_fingerprint', public.e2e_fingerprint(d.device_public_key)),
    'e2e-log:' || log_id::text);
END $$;

-- Upgrade one of my threads to E2E. One-way: there is no downgrade. Every participant needs an identity key and an active device
-- first, or nobody could read what follows.
CREATE OR REPLACE FUNCTION public.e2e_thread_upgrade(p_thread uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE; missing uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.id IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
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

-- Distribute a channel key version: the envelopes of one AES-256-GCM key, one per active device of every participant. A rotation is
-- this same call with a fresh key at the next version; old ciphertext stays under its own version.
CREATE OR REPLACE FUNCTION public.e2e_key_distribute(p_thread uuid, p_version int, p_envelopes jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); log_id bigint;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_threads WHERE id = p_thread AND e2e) THEN
    RAISE EXCEPTION 'this thread is not encrypted' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = a AND state = 'active') THEN
    RAISE EXCEPTION 'this device needs to be registered first' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.e2e_check_envelopes(p_thread, p_version, p_envelopes);
  INSERT INTO public.e2e_channel_keys (thread_id, version, envelopes, created_by) VALUES (p_thread, p_version, p_envelopes, a);
  INSERT INTO public.e2e_directory_log (actor_id, action, subject_user_id, thread_id)
  VALUES (a, 'key_distributed', a, p_thread) RETURNING id INTO log_id;
  PERFORM public.e2e_emit('e2e_key_distributed',
    jsonb_build_object('thread_id', p_thread, 'key_version', p_version, 'distributed_by', a),
    'e2e-log:' || log_id::text);
END $$;

-- Start an encrypted thread with someone I may message (the msg_can_start rule): the thread, the first channel key (version 1) and
-- the first encrypted message, in one call. The other person needs an identity key and an active device first.
CREATE OR REPLACE FUNCTION public.e2e_msg_start(p_thread_id uuid, p_to uuid, p_subject text, p_ciphertext text, p_key_version int, p_envelopes jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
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

-- Send an encrypted reply in an encrypted thread, under a channel-key version the thread already has.
CREATE OR REPLACE FUNCTION public.e2e_msg_reply(p_thread uuid, p_ciphertext text, p_key_version int) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.message_threads WHERE id = p_thread AND e2e) THEN
    RAISE EXCEPTION 'this thread is not encrypted' USING ERRCODE = 'check_violation';
  END IF;
  IF p_ciphertext IS NULL OR NOT public.e2e_ciphertext_ok(p_ciphertext) THEN
    RAISE EXCEPTION 'the message is not an encrypted message' USING ERRCODE = 'check_violation';
  END IF;
  IF p_key_version IS NULL OR NOT EXISTS (SELECT 1 FROM public.e2e_channel_keys WHERE thread_id = p_thread AND version = p_key_version) THEN
    RAISE EXCEPTION 'the key version is unknown for this thread' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.e2e_devices WHERE user_id = a AND state = 'active') THEN
    RAISE EXCEPTION 'this device needs to be registered first' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body, e2e, key_version) VALUES (p_thread, a, p_ciphertext, true, p_key_version) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  RETURN mid;
END $$;

-- The pinned directory: the identity public key and the active devices of people I share a thread with (myself included). A caller
-- cannot enumerate the directory: every other person asked for must share a thread with the caller.
CREATE OR REPLACE FUNCTION public.e2e_directory_json(p_user_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); u uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.e2e_settings_open() THEN RAISE EXCEPTION 'end-to-end encryption is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_user_ids IS NULL OR cardinality(p_user_ids) < 1 OR cardinality(p_user_ids) > 50 THEN
    RAISE EXCEPTION 'one to fifty people' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH u IN ARRAY p_user_ids LOOP
    IF u <> a AND NOT EXISTS (
      SELECT 1 FROM public.message_participants p1 JOIN public.message_participants p2 ON p2.thread_id = p1.thread_id
      WHERE p1.user_id = a AND p2.user_id = u) THEN
      RAISE EXCEPTION 'the directory answers for people you share a thread with' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('users', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', k.user_id::text,
      'identity_public_key', k.identity_public_key,
      'identity_fingerprint', public.e2e_fingerprint(k.identity_public_key),
      'devices', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', dv.id::text, 'device_public_key', dv.device_public_key,
          'device_signing_public_key', dv.device_signing_public_key, 'certificate', dv.certificate,
          'state', dv.state, 'created_at', dv.created_at) ORDER BY dv.created_at)
        FROM public.e2e_devices dv WHERE dv.user_id = k.user_id AND dv.state = 'active'), '[]'::jsonb))
    ) FROM public.e2e_identity_keys k WHERE k.user_id = ANY (p_user_ids)), '[]'::jsonb));
END $$;

-- 6. The plain reply refuses an encrypted thread (patched in place from pg_get_functiondef, never rebuilt from an old copy).
DO $$
DECLARE d text; sig text; anchor text := $q$  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;$q$; n int;
BEGIN
  -- Both live overloads (4256 kept the 4-argument door beside the 5-argument one) refuse an encrypted thread.
  FOREACH sig IN ARRAY ARRAY['public.msg_reply(uuid,text,uuid[],jsonb)','public.msg_reply(uuid,text,uuid[],uuid[],jsonb)'] LOOP
    d := pg_get_functiondef(sig::regprocedure);
    IF position('this thread is encrypted' IN d) = 0 THEN
      n := (length(d) - length(replace(d, anchor, ''))) / length(anchor);
      IF n <> 1 THEN RAISE EXCEPTION 'msg_reply %: guard anchor found % times, expected exactly 1', sig, n; END IF;
      d := replace(d, anchor, anchor || $q$
  IF EXISTS (SELECT 1 FROM public.message_threads WHERE id = p_thread AND e2e) THEN
    RAISE EXCEPTION 'this thread is encrypted: send through the encrypted reply' USING ERRCODE = 'insufficient_privilege';
  END IF;$q$);
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- 7. Ownership and grants: the doors run as the definer (so the guarded-settings trigger sees the admin path); the app may only call
-- the doors, never read or write the tables directly. New functions lose the default PUBLIC execute (9403 canon).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['e2e_fingerprint(text)','e2e_emit(text,jsonb,text)','e2e_key_ok(text)','e2e_ciphertext_ok(text)','e2e_settings()','e2e_settings_open()','e2e_settings_state()',
    'admin_set_e2e_settings(jsonb,text,integer)','e2e_check_envelopes(uuid,integer,jsonb)','e2e_identity_create(text)','e2e_identity_backup(text)',
    'e2e_device_register(text,text,text)','e2e_device_approve(uuid)','e2e_device_revoke(uuid)','e2e_thread_upgrade(uuid)',
    'e2e_key_distribute(uuid,integer,jsonb)','e2e_msg_start(uuid,uuid,text,text,integer,jsonb)','e2e_msg_reply(uuid,text,integer)','e2e_directory_json(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['e2e_settings()','e2e_settings_open()','e2e_settings_state()','admin_set_e2e_settings(jsonb,text,integer)',
      'e2e_identity_create(text)','e2e_identity_backup(text)','e2e_device_register(text,text,text)','e2e_device_approve(uuid)','e2e_device_revoke(uuid)',
      'e2e_thread_upgrade(uuid)','e2e_key_distribute(uuid,integer,jsonb)','e2e_msg_start(uuid,uuid,text,text,integer,jsonb)','e2e_msg_reply(uuid,text,integer)',
      'e2e_directory_json(uuid[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- 8. Data reset plan (house pattern 0370): the directory tables are KEEP like their messages siblings (0011) and the identity tables
-- (user_totp, user_recovery_codes). Without a row in data_reset_plan() the coverage guard of data_reset_core refuses any reset.
DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('e2e_identity_keys' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'e2e_identity_keys', 'e2e_devices', 'e2e_channel_keys', 'e2e_directory_log',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.e2e_identity_keys, public.e2e_devices, public.e2e_channel_keys, public.e2e_directory_log TO pmis_reset_owner;
  END IF;
END $$;
