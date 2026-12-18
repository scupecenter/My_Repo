-- 9627_custom_channel_dispatch (contract 0.15.9627): admin-defined channels (4038 definition store) become
-- fully usable from settings with no coding: a destination may be of a custom_* kind, deliveries are gated
-- and stamped like the built-in channel kinds, the worker claim carries the definition, the test send
-- covers custom destinations, and the policy matrix may store a custom_* column (off by default).
-- Everything stays OFF by default: a custom channel is created disabled, and nothing is queued while the
-- master switch or the channel is off. No permission, role or grant widens.
-- Mirror: db/sql/9627_custom_channel_dispatch.sql (kept byte-identical).

ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_ck;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_ck
  CHECK (kind IN ('webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'mock')
         OR kind ~ '^custom_[a-z][a-z0-9_]{1,39}$');

-- Enabling a custom channel whose auth is none needs no key; the table check is relaxed for that case only.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.outbound_channels'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%secret_enc IS NOT NULL%' LOOP
    EXECUTE format('ALTER TABLE outbound_channels DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_enabled_key_ck;
  ALTER TABLE outbound_channels ADD CONSTRAINT outbound_channels_enabled_key_ck
    CHECK (NOT enabled OR channel = 'mock' OR secret_enc IS NOT NULL
           OR (provider = 'custom' AND coalesce(definition ->> 'auth', '') = 'none'));
END $$;

CREATE OR REPLACE FUNCTION outbound_deliveries_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  SELECT d.kind INTO k FROM public.outbound_destinations d WHERE d.id = NEW.destination_id;
  IF k IN ('whatsapp', 'sms', 'telegram', 'mock') OR k ~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN
    IF NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = k AND c.enabled) THEN RETURN NULL; END IF;
    NEW.channel := k;
    IF NEW.recipient_id IS NULL THEN
      SELECT n.user_id INTO NEW.recipient_id FROM public.notifications n WHERE n.id = NEW.notification_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- The claim also returns the definition so the worker can send through the one generic adapter.
DROP FUNCTION IF EXISTS outbound_claim_channels(integer);
CREATE FUNCTION outbound_claim_channels(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, channel text, target text, payload jsonb, attempts integer, provider text, sender text, secret_enc text, templates jsonb, definition jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  UPDATE public.outbound_deliveries l SET held_since = coalesce(l.held_since, now())
   WHERE l.status = 'queued' AND l.channel IS NOT NULL AND l.next_attempt_at <= now() AND l.recipient_id IS NOT NULL
     AND NOT public.notif_kind_mandatory(l.event) AND public.notif_user_quiet(l.recipient_id);
  RETURN QUERY
  WITH due AS (
    SELECT l.id FROM public.outbound_deliveries l
      JOIN public.outbound_destinations d ON d.id = l.destination_id
      JOIN public.outbound_channels c ON c.channel = l.channel
     WHERE l.status = 'queued' AND l.channel IS NOT NULL AND l.next_attempt_at <= now() AND d.active AND d.archived_at IS NULL AND c.enabled
       AND (l.recipient_id IS NULL OR public.notif_kind_mandatory(l.event) OR NOT public.notif_user_quiet(l.recipient_id))
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, held_since = NULL, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_destinations d, public.outbound_channels c
   WHERE l.id = due.id AND d.id = l.destination_id AND c.channel = l.channel
  RETURNING l.id, l.destination_id, l.channel, d.target, l.payload, l.attempts, c.provider, c.sender, c.secret_enc, c.templates, c.definition;
END $$;

-- Destination door: custom_* kinds, target 5-100, channel must exist (asserted, idempotent).
-- Fresh-install order: 4038 widened the kind line, then 5066 re-created the door narrow
-- (webhook, email, chat) without the messenger target rules, so both stored forms are
-- accepted here; 9668 later re-asserts the union check and skips its function patch once
-- the telegram rule is present.
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure);
  IF position('custom_' IN def) = 0 THEN
    IF position(E'p_kind NOT IN (''webhook'', ''email'', ''chat'', ''whatsapp'', ''sms'', ''telegram'', ''mock'') THEN' IN def) > 0 THEN
      n := E'p_kind NOT IN (''webhook'', ''email'', ''chat'', ''whatsapp'', ''sms'', ''telegram'', ''mock'') THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''webhook, email, chat, whatsapp, sms, telegram or mock.'');';
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_save_outbound_destination: kind line % times, expected 1', cnt; END IF;
      def := replace(def, n, E'(p_kind NOT IN (''webhook'', ''email'', ''chat'', ''whatsapp'', ''sms'', ''telegram'', ''mock'') AND p_kind !~ ''^custom_[a-z][a-z0-9_]{1,39}$'') THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''webhook, email, chat, a messenger channel or an admin-defined channel.'');');
      n := E'IF p_kind = ''mock'' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(''/target'', ''invalid'', ''5 to 100 characters.''); END IF;';
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_save_outbound_destination: mock line % times, expected 1', cnt; END IF;
      def := replace(def, n, n
        || E'\n  IF p_kind ~ ''^custom_[a-z][a-z0-9_]{1,39}$'' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(''/target'', ''invalid'', ''5 to 100 characters.''); END IF;'
        || E'\n  IF p_kind ~ ''^custom_[a-z][a-z0-9_]{1,39}$'' AND NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = p_kind) THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''Add the channel in settings first.''); END IF;');
    ELSE
      n := E'p_kind NOT IN (''webhook'', ''email'', ''chat'') THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''webhook, email or chat.'');';
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_save_outbound_destination: kind line % times, expected 1', cnt; END IF;
      def := replace(def, n, E'(p_kind NOT IN (''webhook'', ''email'', ''chat'', ''whatsapp'', ''sms'', ''telegram'', ''mock'') AND p_kind !~ ''^custom_[a-z][a-z0-9_]{1,39}$'') THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''webhook, email, chat, a messenger channel or an admin-defined channel.'');');
      n := E'A valid email address.''); END IF;';
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_save_outbound_destination: email line % times, expected 1', cnt; END IF;
      def := replace(def, n, n
        || E'\n  IF p_kind IN (\'whatsapp\', \'sms\') AND tgt !~ \'^\\+[1-9][0-9]{6,14}$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A number in international form, for example +218910000000.\'); END IF;'
        || E'\n  IF p_kind = \'telegram\' AND tgt !~ \'^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A chat id or an @name.\'); END IF;'
        || E'\n  IF p_kind = \'mock\' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'5 to 100 characters.\'); END IF;'
        || E'\n  IF p_kind ~ ''^custom_[a-z][a-z0-9_]{1,39}$'' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(''/target'', ''invalid'', ''5 to 100 characters.''); END IF;'
        || E'\n  IF p_kind ~ ''^custom_[a-z][a-z0-9_]{1,39}$'' AND NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = p_kind) THEN errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''Add the channel in settings first.''); END IF;');
    END IF;
    EXECUTE def;
  END IF;
END $$;

-- Channel save door: a custom channel with auth none may be enabled without a key (asserted, idempotent).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'::regprocedure);
  IF position('definition ->> ''auth''' IN def) = 0 THEN
    n := E'IF coalesce(p_enabled, false) AND p_key <> ''mock'' AND NOT haskey THEN';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_save_outbound_channel: secret line % times, expected 1', cnt; END IF;
    def := replace(def, n, E'IF coalesce(p_enabled, false) AND p_key <> ''mock'' AND NOT haskey AND coalesce(cur.definition ->> ''auth'', '''') <> ''none'' THEN');
    EXECUTE def;
  END IF;
END $$;

-- Test send: custom destinations queue through the real worker path, refused while master/channel off.
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_outbound_test(uuid,text)'::regprocedure);
  IF position('custom_' IN def) = 0 THEN
    n := E'IF d.kind IN (''whatsapp'', ''sms'', ''telegram'', ''mock'')';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_outbound_test: channel line % times, expected 1', cnt; END IF;
    def := replace(def, n, E'IF (d.kind IN (''whatsapp'', ''sms'', ''telegram'', ''mock'') OR d.kind ~ ''^custom_[a-z][a-z0-9_]{1,39}$'')');
    EXECUTE def;
  END IF;
END $$;

-- Policy matrix: a custom_* channel key may be stored (boolean, off by default). Works whether or not
-- 9623 (the six extra channels) has run: anchors accept both stored forms.
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_set_notification_policy(jsonb,text,integer)'::regprocedure);
  IF position('custom_' IN def) = 0 THEN
    IF position($a$IF k NOT IN ('in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat') THEN$a$ IN def) > 0 THEN
      n := $a$IF k NOT IN ('in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat') THEN$a$;
      def := replace(def, n, $a$IF k NOT IN ('in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat') AND k !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN$a$);
    ELSE
      n := $a$IF k NOT IN ('in_app', 'email') THEN$a$;
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_set_notification_policy: allowlist % times, expected 1', cnt; END IF;
      def := replace(def, n, $a$IF k NOT IN ('in_app', 'email') AND k !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN$a$);
    END IF;
    -- keep custom_* booleans in the stored row: merge them over the built channels object
    IF position($a$'chat', coalesce((row_ -> 'channels' ->> 'chat')::boolean, false)),$a$ IN def) > 0 THEN
      n := $a$'chat', coalesce((row_ -> 'channels' ->> 'chat')::boolean, false)),$a$;
      def := replace(def, n, $a$'chat', coalesce((row_ -> 'channels' ->> 'chat')::boolean, false)) || coalesce((SELECT jsonb_object_agg(ck, (row_ -> 'channels' -> ck)::boolean) FROM jsonb_object_keys(row_ -> 'channels') AS ck WHERE ck ~ '^custom_[a-z][a-z0-9_]{1,39}$' AND jsonb_typeof(row_ -> 'channels' -> ck) = 'boolean'), '{}'::jsonb),$a$);
    ELSE
      n := $a$'email', coalesce((row_ -> 'channels' ->> 'email')::boolean, false)),$a$;
      cnt := (length(def) - length(replace(def, n, ''))) / length(n);
      IF cnt <> 1 THEN RAISE EXCEPTION '9627 admin_set_notification_policy: stored row % times, expected 1', cnt; END IF;
      def := replace(def, n, $a$'email', coalesce((row_ -> 'channels' ->> 'email')::boolean, false)) || coalesce((SELECT jsonb_object_agg(ck, (row_ -> 'channels' -> ck)::boolean) FROM jsonb_object_keys(row_ -> 'channels') AS ck WHERE ck ~ '^custom_[a-z][a-z0-9_]{1,39}$' AND jsonb_typeof(row_ -> 'channels' -> ck) = 'boolean'), '{}'::jsonb),$a$);
    END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_deliveries_fill()', 'outbound_claim_channels(integer)',
    'admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])',
    'admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)',
    'admin_outbound_test(uuid,text)', 'admin_set_notification_policy(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION outbound_claim_channels(integer),
      admin_save_outbound_channel(text, boolean, text, text, text, boolean, jsonb, integer, integer[], text, integer),
      admin_outbound_test(uuid, text) TO pmis_app;
  END IF;
END $$;
