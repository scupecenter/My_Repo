-- 9623_notification_matrix_all_channels (contract 0.15.9623): the notification policy matrix (Settings > Alerts > Policy)
-- gains the six channels the matrix did not know: sms, whatsapp, telegram, web_push, webhook, chat. All six are OFF by
-- default (the catalogue defaults them false; a stored row keeps them false unless the admin switches one on), and
-- in_app/email keep working exactly as before (still required on every row; the mandatory lock still covers only the
-- channels a mandatory type has on by default). No table, no permission key, no role, no grant, no enum change: the
-- notifications table still carries in_app/email rows only (NotifyChannel), and the six new channels are enforced by the
-- routing decision (NotificationCenterService.channelsFor/route of the centralized module) and the transports that fan
-- out to them (the mail trigger, the outbound engine/worker of 0613/4038, the web-push sender of 0256). The two
-- functions are patched in place from their stored text (same asserted, idempotent replaces as 5073 and 3034); each
-- keeps its owner and grants. Anchors fail loudly when they are absent or not unique.
-- Mirror: db/sql/9623_notification_matrix_all_channels.sql (kept byte-identical).

DO $do$
DECLARE def text; anchor text; repl text;
BEGIN
  -- 1. notif_catalogue(): the catalogue defaults gain the six new channels, all off.
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '9623: function notif_catalogue not found'; END IF;
  anchor := $a$'default_channels', jsonb_build_object('in_app', true, 'email', t.email)$a$;
  repl := $a$'default_channels', jsonb_build_object('in_app', true, 'email', t.email, 'sms', false, 'whatsapp', false, 'telegram', false, 'web_push', false, 'webhook', false, 'chat', false)$a$;
  IF position(repl IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '9623: anchor not found in notif_catalogue'; END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN RAISE EXCEPTION '9623: anchor not unique in notif_catalogue'; END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text; repl text;
BEGIN
  -- 2a. admin_set_notification_policy(): the channels allowlist gains the six new channels.
  def := pg_get_functiondef('public.admin_set_notification_policy(jsonb,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '9623: function admin_set_notification_policy not found'; END IF;
  anchor := $a$IF k NOT IN ('in_app', 'email') THEN errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || k, 'unknown_key', 'Unknown channel.'); END IF;$a$;
  repl := $a$IF k NOT IN ('in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat') THEN errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || k, 'unknown_key', 'Unknown channel.'); END IF;$a$;
  IF position(repl IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '9623: anchor 2a not found in admin_set_notification_policy'; END IF;
    IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN RAISE EXCEPTION '9623: anchor 2a not unique in admin_set_notification_policy'; END IF;
    def := replace(def, anchor, repl);
  END IF;
  -- 2b. The six new channels must be booleans when present (in_app/email stay required, checked by the loop above).
  anchor := $a$        END LOOP;
      END IF;
      -- cells$a$;
  repl := $a$        END LOOP;
        FOREACH ch IN ARRAY ARRAY['sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] LOOP
          IF row_ -> 'channels' ? ch AND jsonb_typeof(row_ -> 'channels' -> ch) IS DISTINCT FROM 'boolean' THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || ch, 'required', 'true or false.');
          END IF;
        END LOOP;
      END IF;
      -- cells$a$;
  IF position(repl IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '9623: anchor 2b not found in admin_set_notification_policy'; END IF;
    IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN RAISE EXCEPTION '9623: anchor 2b not unique in admin_set_notification_policy'; END IF;
    def := replace(def, anchor, repl);
  END IF;
  -- 2c. The stored row keeps all eight channels (the six new ones default to off).
  anchor := $a$'channels', jsonb_build_object('in_app', coalesce((row_ -> 'channels' ->> 'in_app')::boolean, true), 'email', coalesce((row_ -> 'channels' ->> 'email')::boolean, false)),$a$;
  repl := $a$'channels', jsonb_build_object('in_app', coalesce((row_ -> 'channels' ->> 'in_app')::boolean, true), 'email', coalesce((row_ -> 'channels' ->> 'email')::boolean, false), 'sms', coalesce((row_ -> 'channels' ->> 'sms')::boolean, false), 'whatsapp', coalesce((row_ -> 'channels' ->> 'whatsapp')::boolean, false), 'telegram', coalesce((row_ -> 'channels' ->> 'telegram')::boolean, false), 'web_push', coalesce((row_ -> 'channels' ->> 'web_push')::boolean, false), 'webhook', coalesce((row_ -> 'channels' ->> 'webhook')::boolean, false), 'chat', coalesce((row_ -> 'channels' ->> 'chat')::boolean, false)),$a$;
  IF position(repl IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '9623: anchor 2c not found in admin_set_notification_policy'; END IF;
    IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN RAISE EXCEPTION '9623: anchor 2c not unique in admin_set_notification_policy'; END IF;
    def := replace(def, anchor, repl);
  END IF;
  EXECUTE def;
END $do$;
