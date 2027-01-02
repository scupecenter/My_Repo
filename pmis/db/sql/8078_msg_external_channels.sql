-- 8078_msg_external_channels: external channels in Connect (design docs/spec/connect-external-channel.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8078_msg_external_channels.sql (kept identical to prisma/migrations/8078_msg_external_channels/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 8056_msg_open / 8067/8068/8069/8071/8072/8074/8077: the base owns the
-- messaging store, the guarded settings doors and the notification pipeline. This file adds external channels and nothing
-- else: a channel flagged is_external at creation (irreversible) reaches guests from outside the organization, invited by
-- email, who see exactly that channel and nothing else; an email bridge lets a guest take part without opening the app.
-- Everything new is OFF until connect.features.external_channels is turned on; while off no channel is external and no
-- guest account is created. Additive. No new permission key, role or grant.
--
-- Deviations from the design, recorded for the owner:
--   * The design's "channels" table is message_threads (2110): a channel IS a message_threads row of kind 'channel', so
--     is_external and the per-channel inbound mail token live there; "channel participants mark guests" is
--     message_participants.is_guest + invited_email.
--   * The design's "limited account" is NOT the 0872 guest account: that one is view-only with guard triggers forcing the
--     role GUEST and the session guard's read-only lock, and an external guest must post. An external guest is an ordinary
--     local account with no role assignment at all: sign-in, sessions and revocation ride the platform; the limit comes
--     from the participant scope (msg_is_participant), from having no manager and no role (no module, no people, no DM
--     target - msg_can_start refuses even under open messaging - 6b), and from the doors below.
--   * guest_session_days caps the guest's ACCESS, not the platform session: the jobs tick sweeps
--     msg_external_expire_due(), which parts a guest whose acceptance is older than the setting. A parted guest keeps their
--     messages and loses the channel silently, exactly like a leave.
--   * The invite token never touches the database: the API generates it, mails it (sensitive, never logged, the 090
--     convention) and stores only its sha256, like user_invitations.token_hash.
--   * The email bridge carries plain text only, like email_in_receive (0901): attachments arrive when the guest uses the
--     app, through the ordinary chat upload path. Inbound posting needs no actor: the author is the matched guest.
--   * digest_frequency 'immediate' means "on the next jobs tick" - the tick cadence (0530) is the platform's; 'hourly'
--     batches hourly, 'daily' once a day. Muted members are never emailed.
--   * Guests cannot @-mention: msg_mentions returns empty for a guest author. Guests never see presence: presence_of
--     returns empty for a guest caller. People search needs no change: a guest has no manager and no assignment, so the
--     contacts doors already return empty for them.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.external_channels', '{"enabled": false}'::jsonb,
  'Connect external channels (8078): the master door, who may invite guests, the guest access lifetime, the email bridge and its digest cadence, and the per-channel guest cap. Changed only through admin_set_connect_external_channels.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_external_channels ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_external_channels_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_external_channels_delete ON public.settings;
CREATE TRIGGER b_settings_connect_external_channels BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.external_channels') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_external_channels_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.external_channels' OR NEW.key = 'connect.features.external_channels') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_external_channels_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.external_channels') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_external_channels() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "allowed_inviter_roles": ["channel_admin"], "guest_session_days": 30, "email_bridge": true, "digest_frequency": "hourly", "max_guests_per_channel": 50}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.external_channels';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN out; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN out := jsonb_set(out, ARRAY['enabled'], v -> 'enabled'); END IF;
  IF jsonb_typeof(v -> 'allowed_inviter_roles') = 'array'
     AND (SELECT count(*) FROM jsonb_array_elements_text(v -> 'allowed_inviter_roles') s WHERE s IN ('channel_admin','system_admin')) > 0 THEN
    out := jsonb_set(out, ARRAY['allowed_inviter_roles'], (SELECT jsonb_agg(DISTINCT s) FROM jsonb_array_elements_text(v -> 'allowed_inviter_roles') s WHERE s IN ('channel_admin','system_admin')));
  END IF;
  IF jsonb_typeof(v -> 'guest_session_days') = 'number' AND (v ->> 'guest_session_days')::numeric BETWEEN 1 AND 365 THEN
    out := jsonb_set(out, ARRAY['guest_session_days'], v -> 'guest_session_days'); END IF;
  IF jsonb_typeof(v -> 'email_bridge') = 'boolean' THEN out := jsonb_set(out, ARRAY['email_bridge'], v -> 'email_bridge'); END IF;
  IF jsonb_typeof(v -> 'digest_frequency') = 'string' AND v ->> 'digest_frequency' IN ('immediate','hourly','daily') THEN
    out := jsonb_set(out, ARRAY['digest_frequency'], v -> 'digest_frequency'); END IF;
  IF jsonb_typeof(v -> 'max_guests_per_channel') = 'number' AND (v ->> 'max_guests_per_channel')::numeric BETWEEN 1 AND 500 THEN
    out := jsonb_set(out, ARRAY['max_guests_per_channel'], v -> 'max_guests_per_channel'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_external_channels_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_external_channels() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_external_channels_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.external_channels';
  RETURN public.connect_external_channels() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.external_channels'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_external_channels(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; k text; bad text;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'not allowed to edit settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A settings patch must be an object.')); END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Give a reason for the settings change.')); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','allowed_inviter_roles','guest_session_days','email_bridge','digest_frequency','max_guests_per_channel')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown external-channels option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','email_bridge'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'allowed_inviter_roles' THEN
    IF jsonb_typeof(p_value -> 'allowed_inviter_roles') <> 'array'
       OR jsonb_array_length(p_value -> 'allowed_inviter_roles') = 0 THEN
      PERFORM public.wfe_err1('/allowed_inviter_roles', 'invalid', 'Name at least one inviter role.'); END IF;
    SELECT string_agg(s, ', ') INTO bad FROM jsonb_array_elements_text(p_value -> 'allowed_inviter_roles') s
     WHERE s NOT IN ('channel_admin','system_admin');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/allowed_inviter_roles', 'invalid', 'An inviter role must be channel_admin or system_admin.'); END IF;
  END IF;
  IF p_value ? 'guest_session_days' AND (jsonb_typeof(p_value -> 'guest_session_days') <> 'number'
      OR (p_value ->> 'guest_session_days')::int NOT BETWEEN 1 AND 365) THEN
    PERFORM public.wfe_err1('/guest_session_days', 'invalid', 'Guest access lasts 1 to 365 days.');
  END IF;
  IF p_value ? 'digest_frequency' AND (jsonb_typeof(p_value -> 'digest_frequency') <> 'string'
      OR p_value ->> 'digest_frequency' NOT IN ('immediate','hourly','daily')) THEN
    PERFORM public.wfe_err1('/digest_frequency', 'invalid', 'The digest cadence is immediate, hourly or daily.');
  END IF;
  IF p_value ? 'max_guests_per_channel' AND (jsonb_typeof(p_value -> 'max_guests_per_channel') <> 'number'
      OR (p_value ->> 'max_guests_per_channel')::int NOT BETWEEN 1 AND 500) THEN
    PERFORM public.wfe_err1('/max_guests_per_channel', 'invalid', 'Guests per channel are 1 to 500.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.external_channels', '{"enabled": false}'::jsonb,
    'Connect external channels (8078): the master door, who may invite guests, the guest access lifetime, the email bridge and its digest cadence, and the per-channel guest cap. Changed only through admin_set_connect_external_channels.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.external_channels';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.external_channels') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The external-channels settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.external_channels';
  PERFORM public.log_audit_write('connect_external_channels_update', 'setting', 'connect.features.external_channels', before, public.connect_external_channels(), btrim(p_reason));
  RETURN public.connect_external_channels_state();
END $$;

-- 2. The columns. A channel is flagged external at creation and stays external forever (its audience class never silently
-- changes); the per-channel inbound mail token is the address the gateway posts to. Participants carry the guest marks;
-- last_digest_at paces the email bridge.
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS is_external boolean NOT NULL DEFAULT false;
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS external_mail_token text;
CREATE UNIQUE INDEX IF NOT EXISTS message_threads_external_mail_token_uq ON public.message_threads (external_mail_token) WHERE external_mail_token IS NOT NULL;
ALTER TABLE public.message_participants ADD COLUMN IF NOT EXISTS is_guest boolean NOT NULL DEFAULT false;
ALTER TABLE public.message_participants ADD COLUMN IF NOT EXISTS invited_email text;
ALTER TABLE public.message_participants ADD COLUMN IF NOT EXISTS last_digest_at timestamptz;

CREATE OR REPLACE FUNCTION public.msg_external_irreversible() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'an external channel stays external' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS b_msg_threads_external_irrev ON public.message_threads;
CREATE TRIGGER b_msg_threads_external_irrev BEFORE UPDATE ON public.message_threads FOR EACH ROW
  WHEN (OLD.is_external IS DISTINCT FROM NEW.is_external) EXECUTE FUNCTION public.msg_external_irreversible();

CREATE OR REPLACE FUNCTION public.msg_participant_guest_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.is_guest IS DISTINCT FROM NEW.is_guest THEN
    RAISE EXCEPTION 'a guest mark never changes' USING ERRCODE = 'check_violation'; END IF;
  IF NEW.is_guest THEN
    IF NEW.invited_email IS NULL OR btrim(NEW.invited_email) = '' THEN
      RAISE EXCEPTION 'a guest carries the invited email' USING ERRCODE = 'check_violation'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.message_threads t WHERE t.id = NEW.thread_id AND t.kind = 'channel' AND t.is_external) THEN
      RAISE EXCEPTION 'guests belong to external channels only' USING ERRCODE = 'check_violation'; END IF;
  ELSIF NEW.invited_email IS NOT NULL THEN
    RAISE EXCEPTION 'only a guest carries an invited email' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_msg_participants_guest ON public.message_participants;
CREATE TRIGGER b_msg_participants_guest BEFORE INSERT OR UPDATE ON public.message_participants FOR EACH ROW
  EXECUTE FUNCTION public.msg_participant_guest_guard();

-- 3. The invites table (KEEP row in data-reset.md and data_reset_plan(); the app_grants.sql REVOKE line names both roles).
-- One row per (channel, invited email) while live. Participants read it (the members tab lists guests and pending
-- invites); writes only through the doors. The token itself is never stored, only its sha256.
CREATE TABLE public.external_channel_invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id  uuid NOT NULL REFERENCES public.message_threads (id) ON DELETE CASCADE,
  email       text NOT NULL,
  token_hash  text,
  invited_by  uuid NOT NULL REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  revoked_at  timestamptz
);
CREATE UNIQUE INDEX external_channel_invites_live_uq ON public.external_channel_invites (channel_id, lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
ALTER TABLE public.external_channel_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_channel_invites FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.external_channel_invites FOR SELECT USING (
  public.app_is_seeding() OR public.msg_is_participant(channel_id));

-- 4. Who may invite: a channel admin while 'channel_admin' is allowed, or a System Admin while 'system_admin' is.
CREATE OR REPLACE FUNCTION public.msg_external_inviter_ok(p_channel uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_external_channels();
BEGIN
  RETURN ('channel_admin' IN (SELECT jsonb_array_elements_text(f -> 'allowed_inviter_roles')) AND public.msg_channel_admin_of(p_channel))
      OR ('system_admin' IN (SELECT jsonb_array_elements_text(f -> 'allowed_inviter_roles')) AND public.app_actor_is_system_admin());
END $$;

-- 5. Channel creation gains the external flag (CREATE OR REPLACE, behavior unchanged for ordinary channels). Creating an
-- external channel needs the door on and the inviter qualification: the creator becomes the channel admin, so
-- 'channel_admin' covers them; a System Admin rides 'system_admin'. The inbound mail token is born with the channel.
CREATE OR REPLACE FUNCTION public.msg_start_channel(p_members uuid[], p_subject text, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL, p_external boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); tid uuid; mid uuid; mem uuid; n int := 0;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_external, false) THEN
    IF NOT public.connect_external_channels_open() THEN RAISE EXCEPTION 'external channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF NOT (('channel_admin' IN (SELECT jsonb_array_elements_text(public.connect_external_channels() -> 'allowed_inviter_roles')))
            OR public.app_actor_is_system_admin()) THEN
      RAISE EXCEPTION 'not allowed to open an external channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  IF p_subject IS NULL OR char_length(btrim(p_subject)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'a channel needs a name' USING ERRCODE = 'check_violation'; END IF;
  IF p_body IS NULL OR char_length(p_body) < 1 THEN
    RAISE EXCEPTION 'the message text is empty' USING ERRCODE = 'check_violation'; END IF;
  FOREACH mem IN ARRAY coalesce(p_members, '{}'::uuid[]) LOOP
    IF mem IS DISTINCT FROM a AND EXISTS (SELECT 1 FROM public.users WHERE id = mem AND status = 'active' AND NOT is_break_glass) THEN n := n + 1; END IF;
  END LOOP;
  IF n < 2 THEN RAISE EXCEPTION 'a channel needs at least two other people' USING ERRCODE = 'check_violation'; END IF;
  IF n + 1 > (f ->> 'max_members')::int THEN RAISE EXCEPTION 'the channel is over the member limit' USING ERRCODE = 'check_violation'; END IF;
  IF p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0
     AND (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_attachments) AND uploaded_by = a AND message_id IS NULL) <> array_length(p_attachments, 1) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_threads (subject, created_by, kind, is_external, external_mail_token)
  VALUES (btrim(p_subject), a, 'channel', coalesce(p_external, false),
          CASE WHEN coalesce(p_external, false) THEN encode(public.gen_random_bytes(12), 'hex') END)
  RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at, added_by) VALUES (tid, a, now(), a);
  INSERT INTO public.message_participants (thread_id, user_id, added_by)
  SELECT DISTINCT tid, u.mem, a FROM unnest(coalesce(p_members, '{}'::uuid[])) AS u(mem)
  WHERE u.mem IS DISTINCT FROM a AND EXISTS (SELECT 1 FROM public.users WHERE id = u.mem AND status = 'active' AND NOT is_break_glass);
  INSERT INTO public.messages (thread_id, author_id, body, is_original) VALUES (tid, a, p_body, true) RETURNING id INTO mid;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', btrim(p_subject), left(btrim(p_body), 140), '/messages/' || tid::text
  FROM public.message_participants p WHERE p.thread_id = tid AND p.user_id <> a;
  RETURN tid;
END $$;

-- One door, one signature: the 2110 5-arg overload goes away; the 6-arg keeps its exact access shape (PUBLIC like the
-- pre-9403 original, sham_app like the original; the service connects as sham_app).
DROP FUNCTION public.msg_start_channel(uuid[], text, text, uuid[], jsonb);
GRANT EXECUTE ON FUNCTION public.msg_start_channel(uuid[], text, text, uuid[], jsonb, boolean) TO sham_app;

-- 6. The doors.
CREATE OR REPLACE FUNCTION public.msg_external_invite(p_channel uuid, p_email text, p_token_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_external_channels(); t public.message_threads%ROWTYPE; iid uuid; em text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'external channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'the invite token hash is missing' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'the guest email is not an email address' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_channel;
  IF t.id IS NULL OR t.kind <> 'channel' OR NOT t.is_external THEN RAISE EXCEPTION 'not an external channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_external_inviter_ok(p_channel) THEN RAISE EXCEPTION 'not allowed to invite guests' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (SELECT count(*) FROM public.message_participants p WHERE p.thread_id = p_channel AND p.is_guest AND p.left_at IS NULL) >= (f ->> 'max_guests_per_channel')::int THEN
    RAISE EXCEPTION 'the channel is at its guest limit' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF EXISTS (SELECT 1 FROM public.users u JOIN public.message_participants p ON p.user_id = u.id AND p.left_at IS NULL
             WHERE p.thread_id = p_channel AND lower(u.email) = em) THEN
    RAISE EXCEPTION 'this person is already in the channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  INSERT INTO public.external_channel_invites (channel_id, email, token_hash, invited_by) VALUES (p_channel, em, p_token_hash, a) RETURNING id INTO iid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('connect_external_invite', 'external_channel_invite', iid::text, jsonb_build_object('channel_id', p_channel, 'email', em), a);
  RETURN iid;
END $$;

CREATE OR REPLACE FUNCTION public.msg_external_revoke(p_invite uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); i public.external_channel_invites%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_external_channels_open() THEN RAISE EXCEPTION 'external channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO i FROM public.external_channel_invites WHERE id = p_invite;
  IF i.id IS NULL OR i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'no such live invite' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT (i.invited_by = a OR public.msg_external_inviter_ok(i.channel_id)) THEN
    RAISE EXCEPTION 'not allowed to revoke this invite' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.external_channel_invites SET revoked_at = now(), token_hash = NULL WHERE id = p_invite;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, actor_id)
  VALUES ('connect_external_revoke', 'external_channel_invite', p_invite::text,
          jsonb_build_object('channel_id', i.channel_id, 'email', i.email), jsonb_build_object('revoked', true), a);
END $$;

CREATE OR REPLACE FUNCTION public.msg_external_accept(p_token_hash text, p_display text, p_password_hash text) RETURNS TABLE (r_status text, r_user uuid, r_channel uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.external_channel_invites%ROWTYPE; t public.message_threads%ROWTYPE; uid uuid; f jsonb;
BEGIN
  -- No actor: the guest has no session yet. The token is the authority, like inv_accept (090).
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_password_hash IS NULL OR p_password_hash NOT LIKE '$argon2id$%' THEN
    r_status := 'invalid'; RETURN NEXT; RETURN;
  END IF;
  IF p_display IS NULL OR char_length(btrim(p_display)) NOT BETWEEN 1 AND 120 THEN
    r_status := 'invalid'; RETURN NEXT; RETURN;
  END IF;
  SELECT * INTO i FROM public.external_channel_invites WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL THEN r_status := 'invalid'; RETURN NEXT; RETURN; END IF;
  -- No actor, so the raw row is read with the safe defaults inline (connect_external_channels() needs a signed-in actor).
  SELECT value INTO f FROM public.settings WHERE key = 'connect.features.external_channels';
  IF f IS NULL OR coalesce(f ->> 'enabled', 'false') <> 'true' THEN r_status := 'off'; RETURN NEXT; RETURN; END IF;
  IF coalesce(f ->> 'max_guests_per_channel', '50') !~ '^[0-9]+$' THEN f := jsonb_set(f, ARRAY['max_guests_per_channel'], '50'::jsonb); END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = i.channel_id;
  IF t.id IS NULL OR NOT t.is_external OR t.archived_at IS NOT NULL THEN r_status := 'invalid'; RETURN NEXT; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE lower(email) = i.email) THEN r_status := 'conflict'; RETURN NEXT; RETURN; END IF;
  IF (SELECT count(*) FROM public.message_participants p WHERE p.thread_id = i.channel_id AND p.is_guest AND p.left_at IS NULL) >= (f ->> 'max_guests_per_channel')::int THEN
    r_status := 'full'; RETURN NEXT; RETURN;
  END IF;
  INSERT INTO public.users (email, display_name, status, updated_at) VALUES (i.email, btrim(p_display), 'active', now()) RETURNING id INTO uid;
  INSERT INTO public.local_credentials (user_id, password_hash, must_change, set_by) VALUES (uid, p_password_hash, false, uid);
  INSERT INTO public.message_participants (thread_id, user_id, added_by, is_guest, invited_email) VALUES (i.channel_id, uid, i.invited_by, true, i.email);
  UPDATE public.external_channel_invites SET accepted_at = now(), token_hash = NULL WHERE id = i.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('connect_external_accept', 'external_channel_invite', i.id::text,
          jsonb_build_object('channel_id', i.channel_id, 'email', i.email, 'user_id', uid), uid);
  r_status := 'accepted'; r_user := uid; r_channel := i.channel_id; RETURN NEXT; RETURN;
END $$;

CREATE OR REPLACE FUNCTION public.msg_external_remove(p_channel uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.message_participants%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_external_channels_open() THEN RAISE EXCEPTION 'external channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_external_inviter_ok(p_channel) THEN RAISE EXCEPTION 'not allowed to remove guests' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.message_participants WHERE thread_id = p_channel AND user_id = p_user AND left_at IS NULL;
  IF p.thread_id IS NULL OR NOT p.is_guest THEN RAISE EXCEPTION 'not a guest of this channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.message_participants SET left_at = now() WHERE thread_id = p_channel AND user_id = p_user;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('connect_external_remove', 'message_thread', p_channel::text,
          jsonb_build_object('user_id', p_user, 'invited_email', p.invited_email), a);
END $$;

-- The members tab: the channel's guests (active and parted) and its invites, with the inbound mail token for admins.
CREATE OR REPLACE FUNCTION public.msg_external_guests(p_channel uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE; adm boolean;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_channel) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_channel;
  IF t.id IS NULL OR NOT t.is_external THEN RAISE EXCEPTION 'not an external channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  adm := public.msg_external_inviter_ok(p_channel);
  RETURN jsonb_build_object(
    'is_external', true,
    'mail_token', CASE WHEN adm AND public.connect_external_channels() ->> 'email_bridge' = 'true' THEN t.external_mail_token END,
    'guests', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'email', p.invited_email, 'display_name', u.display_name,
                                                           'left', p.left_at IS NOT NULL) ORDER BY u.display_name COLLATE "C")
      FROM public.message_participants p JOIN public.users u ON u.id = p.user_id
      WHERE p.thread_id = p_channel AND p.is_guest), '[]'::jsonb),
    'invites', CASE WHEN adm THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'created_at', i.created_at,
        'accepted', i.accepted_at IS NOT NULL, 'revoked', i.revoked_at IS NOT NULL) ORDER BY i.created_at DESC)
      FROM public.external_channel_invites i WHERE i.channel_id = p_channel), '[]'::jsonb) END);
END $$;

-- The session layer's guest check (the API's user-state read runs without an actor, and message_participants is
-- FORCE-RLS): is this user a live external-channel guest? The live row is the limited account's pass (see 7 below).
CREATE OR REPLACE FUNCTION public.msg_external_guest_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.message_participants p WHERE p.user_id = p_user AND p.is_guest AND p.left_at IS NULL)
$$;

-- 6b. A live guest never starts a DM, even while the org's messaging is open to everyone (2100's msg_can_start would
-- otherwise allow any active pair). CREATE OR REPLACE: owner and grants keep; the only change is the guest clause.
CREATE OR REPLACE FUNCTION public.msg_can_start(p_from uuid, p_to uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_from IS DISTINCT FROM p_to AND EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND status = 'active' AND NOT is_break_glass)
     AND NOT public.msg_external_guest_active(p_from)
     AND (public.messaging_open()
          OR public.app_user_is_system_admin(p_from)
          OR EXISTS (SELECT 1 FROM public.users WHERE id = p_from AND manager_id = p_to)
          OR EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND manager_id = p_from))
$$;

-- The email bridge inbound (public, the gateway posts here): the per-channel token names the channel, the sender must be
-- one of its guests by invited email. Plain text only; no actor, the author is the matched guest.
CREATE OR REPLACE FUNCTION public.msg_external_receive(p_token text, p_from text, p_subject text, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; t public.message_threads%ROWTYPE; g uuid; b text := left(btrim(coalesce(p_body, '')), 5000); mid uuid; em text := lower(btrim(coalesce(p_from, '')));
BEGIN
  SELECT value INTO f FROM public.settings WHERE key = 'connect.features.external_channels';
  IF f IS NULL OR coalesce(f ->> 'enabled', 'false') <> 'true' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'off'); END IF;
  IF coalesce(f ->> 'email_bridge', 'true') <> 'true' THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'bridge_off'); END IF;
  SELECT * INTO t FROM public.message_threads WHERE external_mail_token = nullif(btrim(coalesce(p_token, '')), '') AND is_external;
  IF t.id IS NULL OR t.archived_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'unknown'); END IF;
  SELECT p.user_id INTO g FROM public.message_participants p
  WHERE p.thread_id = t.id AND p.is_guest AND p.left_at IS NULL AND lower(p.invited_email) = em;
  IF g IS NULL THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'sender'); END IF;
  IF b = '' THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'empty'); END IF;
  INSERT INTO public.messages (thread_id, author_id, body) VALUES (t.id, g, b) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = t.id;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', coalesce(nullif(btrim(t.subject), ''), 'External channel'), left(b, 140), '/messages/' || t.id::text
  FROM public.message_participants p WHERE p.thread_id = t.id AND p.user_id <> g AND p.left_at IS NULL;
  RETURN jsonb_build_object('status', 'posted', 'message_id', mid);
END $$;

-- The digest worker's doors (job context, no actor): who is due, what for; then the mark. A guest is due when their
-- channel has mail-bridge on, they are not muted, and unseen messages exist past their cadence.
CREATE OR REPLACE FUNCTION public.msg_external_digest_due() RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; freq text;
BEGIN
  SELECT value INTO f FROM public.settings WHERE key = 'connect.features.external_channels';
  IF f IS NULL OR coalesce(f ->> 'enabled', 'false') <> 'true' OR coalesce(f ->> 'email_bridge', 'true') <> 'true' THEN RETURN; END IF;
  freq := coalesce(f ->> 'digest_frequency', 'hourly');
  RETURN QUERY
  WITH guests AS (
    SELECT p.user_id, p.thread_id, p.last_digest_at,
           coalesce(p.last_digest_at, (SELECT max(i.accepted_at) FROM public.external_channel_invites i
                                       WHERE i.channel_id = p.thread_id AND lower(i.email) = lower(p.invited_email)),
                    '-infinity'::timestamptz) AS since
    FROM public.message_participants p
    WHERE p.is_guest AND p.left_at IS NULL)
  SELECT jsonb_build_object('user_id', p.user_id, 'email', u.email, 'display_name', u.display_name,
                            'channel_id', t.id, 'channel', t.subject,
                            'messages', (SELECT jsonb_agg(jsonb_build_object('author', wu.display_name, 'body', left(m.body, 280), 'created_at', m.created_at) ORDER BY m.created_at)
                                         FROM (SELECT * FROM public.messages mm WHERE mm.thread_id = t.id AND mm.created_at > p.since AND mm.author_id <> p.user_id ORDER BY mm.created_at DESC LIMIT 20) m
                                         JOIN public.users wu ON wu.id = m.author_id))
  FROM guests p
  JOIN public.users u ON u.id = p.user_id AND u.status = 'active' AND u.deleted_at IS NULL
  JOIN public.message_threads t ON t.id = p.thread_id AND t.is_external AND t.archived_at IS NULL
  WHERE NOT coalesce((SELECT pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()) FROM public.message_thread_prefs pr WHERE pr.thread_id = p.thread_id AND pr.user_id = p.user_id), false)
    AND (freq = 'immediate'
         OR (freq = 'hourly' AND coalesce(p.last_digest_at, p.since) < now() - interval '1 hour')
         OR (freq = 'daily' AND coalesce(p.last_digest_at, '-infinity'::timestamptz) < date_trunc('day', now())))
    AND EXISTS (SELECT 1 FROM public.messages m WHERE m.thread_id = t.id AND m.author_id <> p.user_id AND m.created_at > p.since);
END $$;

CREATE OR REPLACE FUNCTION public.msg_external_digest_send(p_channel uuid, p_user uuid, p_subject text, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE em text;
BEGIN
  -- The mail door of the job (mail_send_to_address needs a signed-in actor; a job has none): one enqueue + the mark,
  -- atomically. mail_enqueue_internal checks the address, the shape and the per-recipient cap itself.
  SELECT u.email INTO em FROM public.users u
    JOIN public.message_participants p ON p.thread_id = p_channel AND p.user_id = u.id AND p.is_guest AND p.left_at IS NULL
  WHERE u.id = p_user AND u.status = 'active' AND u.deleted_at IS NULL;
  IF em IS NULL THEN RETURN; END IF;
  PERFORM public.mail_enqueue_internal('connect.external_digest', em, p_user, p_subject, p_body, NULL, false,
    jsonb_build_object('via', 'job', 'job', 'external_digest'));
  UPDATE public.message_participants SET last_digest_at = now() WHERE thread_id = p_channel AND user_id = p_user AND is_guest;
END $$;

-- The access sweep (job context): a guest whose acceptance is older than guest_session_days leaves the channel without
-- trace beyond the messages they wrote, exactly like a leave.
CREATE OR REPLACE FUNCTION public.msg_external_expire_due() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  WITH due AS (
    UPDATE public.message_participants p SET left_at = now()
    WHERE p.is_guest AND p.left_at IS NULL
      AND (SELECT max(i.accepted_at) FROM public.external_channel_invites i WHERE i.channel_id = p.thread_id AND lower(i.email) = lower(p.invited_email))
          < now() - make_interval(days => (SELECT coalesce(nullif(value ->> 'guest_session_days', '')::int, 30) FROM public.settings WHERE key = 'connect.features.external_channels'))
    RETURNING 1)
  SELECT count(*) INTO n FROM due;
  RETURN n;
END $$;

-- 7. Housekeeping on the replaced doors (CREATE OR REPLACE, owner and grants keep). A guest author gets no mentions; a
-- guest caller gets no presence; the ordinary member-removal door sends guests to msg_external_remove.
CREATE OR REPLACE FUNCTION public.msg_mentions(p_thread uuid, p_mentions uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.message_participants g WHERE g.user_id = public.app_actor() AND g.is_guest AND g.left_at IS NULL)
              THEN ARRAY[]::uuid[]
              ELSE coalesce((SELECT array_agg(x.id)
    FROM (SELECT u.id FROM public.users u
          JOIN public.message_participants p ON p.user_id = u.id
            AND p.thread_id = coalesce((SELECT t.parent_channel_id FROM public.message_threads t WHERE t.id = p_thread), p_thread)
          WHERE u.id = ANY (p_mentions) AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
            AND u.id IS DISTINCT FROM public.app_actor() ORDER BY u.id LIMIT 20) x), ARRAY[]::uuid[]) END
$function$;

CREATE OR REPLACE FUNCTION public.presence_of(p_users uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; thr int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_participants g WHERE g.user_id = public.app_actor() AND g.is_guest AND g.left_at IS NULL) THEN
    RETURN '{}'::jsonb; END IF;
  IF NOT public.connect_presence_open() THEN RETURN '{}'::jsonb; END IF;
  IF coalesce(array_length(p_users, 1), 0) > 200 THEN
    RAISE EXCEPTION 'presence reads at most 200 users' USING ERRCODE = 'invalid_parameter_value'; END IF;
  f := public.connect_presence();
  thr := greatest((f ->> 'away_after_minutes')::int * 60, (f ->> 'offline_grace_seconds')::int);
  -- last_active_at is ABSENT (not null) while show_last_seen is off: the key marks the organization's choice.
  RETURN (SELECT coalesce(jsonb_object_agg(u.id::text, jsonb_build_object(
           'status', CASE WHEN p.status IN ('busy','dnd') AND (p.until IS NULL OR p.until > now()) THEN p.status
                          WHEN p.last_active_at IS NOT NULL AND p.last_active_at > now() - make_interval(secs => thr) THEN 'available'
                          ELSE 'away' END,
           'message', CASE WHEN p.message IS NOT NULL AND (p.until IS NULL OR p.until > now()) THEN p.message END)
           || CASE WHEN (f ->> 'show_last_seen')::boolean THEN jsonb_build_object('last_active_at', p.last_active_at) ELSE '{}'::jsonb END), '{}'::jsonb)
  FROM unnest(coalesce(p_users, ARRAY[]::uuid[])) u(id)
  JOIN public.users usr ON usr.id = u.id
  LEFT JOIN public.user_presence p ON p.user_id = u.id
  -- My own row always reads (my menu and my dot are mine); `nobody` hides me from OTHERS.
  WHERE u.id = public.app_actor() OR coalesce(NULLIF(usr.ui_prefs -> 'connect' ->> 'presence_visibility', ''), f ->> 'default_visibility') <> 'nobody');
END $$;

CREATE OR REPLACE FUNCTION public.msg_channel_remove(p_thread uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.channels_open() THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) THEN RAISE EXCEPTION 'only the channel admin removes people' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_user = t.created_by THEN RAISE EXCEPTION 'the creator cannot be removed' USING ERRCODE = 'check_violation'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_participants p WHERE p.thread_id = p_thread AND p.user_id = p_user AND p.is_guest AND p.left_at IS NULL) THEN
    RAISE EXCEPTION 'a guest leaves through the external channel doors' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.message_participants SET left_at = now() WHERE thread_id = p_thread AND user_id = p_user AND left_at IS NULL;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('channel_member_remove', 'message_thread', p_thread::text, jsonb_build_object('user_id', p_user), a);
END $$;

-- 8. Data reset plan (house pattern 0370): external_channel_invites is KEEP like its messages siblings.
DO $$
DECLARE def text; anchor text := $q$'message_pins', 'link_previews', 'message_link_hides', 'message_drafts',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('external_channel_invites' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_pins', 'link_previews', 'message_link_hides', 'message_drafts', 'external_channel_invites',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.external_channel_invites TO pmis_reset_owner;
  END IF;
END $$;

-- 9. EXECUTE on the doors, same shape as 8069/8071/8072/8074/8077. New functions lose the default PUBLIC execute (9403
-- canon); msg_start_channel / msg_channel_remove / msg_mentions / presence_of are CREATE OR REPLACE and keep their owner
-- and grants. The definer roles get EXECUTE on the new doors too; the app roles read the invites table through its
-- participant policy.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_external_channels', 'connect_external_channels_open', 'connect_external_channels_state',
    'admin_set_connect_external_channels', 'msg_external_irreversible', 'msg_participant_guest_guard', 'msg_external_inviter_ok',
    'msg_external_invite', 'msg_external_revoke', 'msg_external_accept', 'msg_external_remove', 'msg_external_guests', 'msg_external_guest_active',
    'msg_external_receive', 'msg_external_digest_due', 'msg_external_digest_send', 'msg_external_expire_due'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.external_channel_invites TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_external_channels() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_external_channels_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_external_channels_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_external_channels(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_inviter_ok(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_invite(uuid, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_revoke(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_accept(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_remove(uuid, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_guests(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_guest_active(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_receive(text, text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_digest_due() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_digest_send(uuid, uuid, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_external_expire_due() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON public.external_channel_invites TO sham_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_external_channels() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_external_channels_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_external_channels_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_external_channels(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_inviter_ok(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_invite(uuid, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_revoke(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_accept(text, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_remove(uuid, uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_guests(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_guest_active(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_receive(text, text, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_digest_due() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_digest_send(uuid, uuid, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_external_expire_due() TO %I', f);
    END IF;
  END LOOP;
END $$;
