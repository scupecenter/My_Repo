-- 202701021538_notification_deliveries: U-04, one delivery record per notification and channel (first PR of the item).
-- Mirror: db/sql/202701021538_notification_deliveries.sql (kept byte-identical).
--
-- Additive. One new table, one trigger on notifications, one trigger on mail_outbox, three functions. No existing row, column, grant or behaviour changes: the bell, the push sender and the mail
-- sender keep working exactly as before and now also leave a status row that an admin can read.
--   * notification_deliveries(notification_id, channel, status, attempts, next_attempt_at, last_error, ref_id): one row per notification and channel, unique per pair.
--     channel: in_app, push, mail (webhook: one row per notification, the worst status across its outbound destinations; the outbound_deliveries log stays the detail).
--     status: queued, sent, failed, skipped. in_app is `sent` when the notification is stored; push is `queued` when the person has a registered browser; mail mirrors the mail_outbox row that
--     mail_on_notification() queued (queued/sending -> queued, sent/logged -> sent, dead -> failed, suppressed -> skipped), kept in step by a trigger on mail_outbox status.
--   * notification_delivery_push_mark(subscription, up_to, outcome): called by the push sender just before push_mark(); moves the push rows of that browser's person up to the cursor (ok -> sent, failed -> attempts + 1 and
--     failed, gone -> skipped when no browser is left).
--   * notification_deliveries_json(channel, status, limit): the admin read (System Admin or a delegate of admin.settings view): counts by channel and status, and the latest rows, with the person and the kind.
--   * The table goes with its notifications in the data reset (a 'delete' table of the notifications part; data_reset_plan and data_reset_core patched in place, the 5067 pattern). It is deleted with its notification (ON DELETE CASCADE).
-- Rows are written and changed only by these definer functions and triggers; the app role has no grant on the table.

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id  uuid        NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  user_id          uuid        NOT NULL,
  channel          text        NOT NULL CHECK (channel IN ('in_app', 'push', 'mail', 'webhook')),
  status           text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts         integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  timestamptz,
  last_error       text        CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  ref_id           uuid,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT notification_deliveries_one_per_channel UNIQUE (notification_id, channel)
);
CREATE INDEX IF NOT EXISTS notification_deliveries_status_idx ON notification_deliveries (status, channel, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_deliveries_user_idx ON notification_deliveries (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_deliveries_ref_idx ON notification_deliveries (ref_id) WHERE ref_id IS NOT NULL;
ALTER TABLE notification_deliveries OWNER TO sham_definer;
REVOKE ALL ON notification_deliveries FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_deliveries TO sham_definer;
GRANT SELECT, DELETE ON notification_deliveries TO pmis_reset_owner;

-- the status of a mail row as a delivery status
CREATE OR REPLACE FUNCTION notif_delivery_mail_status(p_status text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_status WHEN 'sent' THEN 'sent' WHEN 'logged' THEN 'sent' WHEN 'dead' THEN 'failed' WHEN 'suppressed' THEN 'skipped' ELSE 'queued' END
$$;

-- the webhook row of a notification: the worst status across its outbound_deliveries rows (failed > queued > sent > skipped); no row when there are none
CREATE OR REPLACE FUNCTION notif_delivery_webhook_sync(p_notification uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer; st text; att integer; nxt timestamptz; err text; uid uuid;
BEGIN
  SELECT count(*), max(CASE o.status WHEN 'dead' THEN 4 WHEN 'queued' THEN 3 WHEN 'sent' THEN 2 ELSE 1 END)::int::text, max(o.attempts), min(o.next_attempt_at) FILTER (WHERE o.status = 'queued'),
         max(left(o.last_error, 500))
    INTO n, st, att, nxt, err FROM public.outbound_deliveries o WHERE o.notification_id = p_notification;
  IF n = 0 THEN RETURN; END IF;
  SELECT user_id INTO uid FROM public.notifications WHERE id = p_notification;
  IF uid IS NULL THEN RETURN; END IF;
  INSERT INTO public.notification_deliveries (notification_id, user_id, channel, status, attempts, next_attempt_at, last_error)
  VALUES (p_notification, uid, 'webhook', CASE st WHEN '4' THEN 'failed' WHEN '3' THEN 'queued' WHEN '2' THEN 'sent' ELSE 'skipped' END, att, nxt, err)
  ON CONFLICT (notification_id, channel) DO UPDATE SET status = EXCLUDED.status, attempts = EXCLUDED.attempts, next_attempt_at = EXCLUDED.next_attempt_at,
         last_error = EXCLUDED.last_error, updated_at = clock_timestamp();
END $$;

CREATE OR REPLACE FUNCTION notification_deliveries_on_outbound() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.attempts IS DISTINCT FROM OLD.attempts THEN
    BEGIN PERFORM public.notif_delivery_webhook_sync(NEW.notification_id); EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM; END;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_notification_deliveries_outbound ON outbound_deliveries;
CREATE TRIGGER zz_notification_deliveries_outbound AFTER UPDATE OF status, attempts ON outbound_deliveries FOR EACH ROW EXECUTE FUNCTION notification_deliveries_on_outbound();

-- written when a notification is stored. It fires after z_mail_on_notification (trigger names run in order), so the mail row, when there is one, already exists.
CREATE OR REPLACE FUNCTION notification_deliveries_on_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE mo record;
BEGIN
  IF NEW.channel <> 'in_app' THEN RETURN NULL; END IF;
  BEGIN
    INSERT INTO public.notification_deliveries (notification_id, user_id, channel, status) VALUES (NEW.id, NEW.user_id, 'in_app', 'sent') ON CONFLICT DO NOTHING;
    IF EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = NEW.user_id) THEN
      INSERT INTO public.notification_deliveries (notification_id, user_id, channel, status, next_attempt_at) VALUES (NEW.id, NEW.user_id, 'push', 'queued', clock_timestamp()) ON CONFLICT DO NOTHING;
    END IF;
    SELECT m.id, m.status, m.attempts, m.next_attempt_at, m.last_error INTO mo FROM public.mail_outbox m WHERE m.dedup_key = 'notification:' || NEW.id::text;
    IF mo.id IS NOT NULL THEN
      INSERT INTO public.notification_deliveries (notification_id, user_id, channel, status, attempts, next_attempt_at, last_error, ref_id)
      VALUES (NEW.id, NEW.user_id, 'mail', public.notif_delivery_mail_status(mo.status), mo.attempts, mo.next_attempt_at, left(mo.last_error, 500), mo.id) ON CONFLICT DO NOTHING;
    END IF;
    PERFORM public.notif_delivery_webhook_sync(NEW.id);
  EXCEPTION WHEN others THEN
    -- a status row must never break the change that notified
    PERFORM public.log_system_write('warn', 'notifications', 'delivery row not written', jsonb_build_object('notification_id', NEW.id, 'error', left(SQLERRM, 200)), NEW.user_id, NULL);
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_notification_deliveries ON notifications;
CREATE TRIGGER zz_notification_deliveries AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION notification_deliveries_on_notification();

-- the mail sender changes mail_outbox.status; the delivery row follows
CREATE OR REPLACE FUNCTION notification_deliveries_on_mail() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.attempts IS DISTINCT FROM OLD.attempts THEN
    BEGIN
      UPDATE public.notification_deliveries SET status = public.notif_delivery_mail_status(NEW.status), attempts = NEW.attempts, next_attempt_at = NEW.next_attempt_at,
             last_error = left(NEW.last_error, 500), updated_at = clock_timestamp()
       WHERE channel = 'mail' AND ref_id = NEW.id;
    EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_notification_deliveries_mail ON mail_outbox;
CREATE TRIGGER zz_notification_deliveries_mail AFTER UPDATE OF status, attempts ON mail_outbox FOR EACH ROW EXECUTE FUNCTION notification_deliveries_on_mail();


-- Review of #2097: notification_delivery_push_mark is a SECURITY DEFINER writer granted to the application role with no owner or job
-- check: SQL running as the application role could rewrite anyone's push delivery rows (mark sent, burn attempts, skip) for any subscription
-- id. Only the web_push sender calls it, after the real send; the sender runs under the runner's signed 'web_push' job context
-- (push.service.ts), which the application role cannot mint itself. REVOKE EXECUTE is not possible: the sender runs as the application role.
CREATE OR REPLACE FUNCTION notif_delivery_require_push_mark() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'notification deliveries: a verified web_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION notif_delivery_require_push_mark() OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION notif_delivery_require_push_mark() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notif_delivery_require_push_mark() TO sham_definer;
END $$;

-- the push sender calls this after push_mark(): the push rows of the person up to the cursor
CREATE OR REPLACE FUNCTION notification_delivery_push_mark(p_sub uuid, p_up_to timestamptz, p_outcome text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0; p_user uuid;
BEGIN
  PERFORM public.notif_delivery_require_push_mark();
  SELECT s.user_id INTO p_user FROM public.push_subscriptions s WHERE s.id = p_sub;
  IF p_user IS NULL THEN RETURN 0; END IF;
  IF p_outcome NOT IN ('ok', 'gone', 'failed') THEN RAISE EXCEPTION 'notification_delivery_push_mark: bad outcome'; END IF;
  IF p_outcome = 'ok' THEN
    UPDATE public.notification_deliveries d SET status = 'sent', next_attempt_at = NULL, last_error = NULL, updated_at = clock_timestamp()
     WHERE d.user_id = p_user AND d.channel = 'push' AND d.status IN ('queued', 'failed') AND d.created_at <= p_up_to;
  ELSIF p_outcome = 'failed' THEN
    UPDATE public.notification_deliveries d SET status = 'failed', attempts = d.attempts + 1, last_error = 'Web Push failed', updated_at = clock_timestamp()
     WHERE d.user_id = p_user AND d.channel = 'push' AND d.status = 'queued' AND d.created_at <= p_up_to;
  ELSIF NOT EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = p_user AND s.id <> p_sub) THEN
    UPDATE public.notification_deliveries d SET status = 'skipped', next_attempt_at = NULL, last_error = 'No registered browser left', updated_at = clock_timestamp()
     WHERE d.user_id = p_user AND d.channel = 'push' AND d.status = 'queued';
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- the admin read
CREATE OR REPLACE FUNCTION notification_deliveries_json(p_channel text DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := greatest(1, least(coalesce(p_limit, 50), 200));
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'notification deliveries: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_channel IS NOT NULL AND p_channel NOT IN ('in_app', 'push', 'mail', 'webhook') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/channel', 'invalid', 'in_app, push, mail or webhook.'))); END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('queued', 'sent', 'failed', 'skipped') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'queued, sent, failed or skipped.'))); END IF;
  RETURN jsonb_build_object(
    'counts', (SELECT coalesce(jsonb_agg(jsonb_build_object('channel', c.channel, 'status', c.status, 'count', c.n) ORDER BY c.channel, c.status), '[]'::jsonb)
                 FROM (SELECT d.channel, d.status, count(*)::int AS n FROM public.notification_deliveries d GROUP BY d.channel, d.status) c),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'notification_id', x.notification_id, 'kind', x.kind, 'title', x.title, 'user', public.wfe_user_ref(x.user_id),
                 'channel', x.channel, 'status', x.status, 'attempts', x.attempts, 'next_attempt_at', x.next_attempt_at, 'last_error', x.last_error,
                 'created_at', x.created_at, 'updated_at', x.updated_at) ORDER BY x.created_at DESC, x.id), '[]'::jsonb)
                FROM (SELECT d.*, n.kind, n.title FROM public.notification_deliveries d JOIN public.notifications n ON n.id = d.notification_id
                       WHERE (p_channel IS NULL OR d.channel = p_channel) AND (p_status IS NULL OR d.status = p_status)
                       ORDER BY d.created_at DESC, d.id LIMIT lim) x));
END $$;

-- data reset: the table is deleted with its notification (ON DELETE CASCADE), so it is a 'delete' table of the notifications part, not a log: as a log the reset
-- failed its KEEP check (log: 36 -> 0). data_reset_plan() and data_reset_core() are accumulating functions: patched in place, idempotently (the 5067 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''notification_deliveries''' IN def) = 0 THEN
    IF position('(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the notifications row was not found'; END IF;
    def := replace(def, '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),',
      '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''), (''notification_deliveries'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''notification_deliveries''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''notification_deliveries'', ');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_delivery_mail_status(text)', 'notification_deliveries_on_notification()', 'notification_deliveries_on_mail()', 'notif_delivery_webhook_sync(uuid)', 'notification_deliveries_on_outbound()', 'notification_delivery_push_mark(uuid,timestamptz,text)', 'notification_deliveries_json(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION notification_delivery_push_mark(uuid, timestamptz, text), notification_deliveries_json(text, text, integer) TO sham_app;
  END IF;
END $$;
