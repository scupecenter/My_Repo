-- 10562_my_day_push (C5-15): push notifications specific to the "My Day" page.
-- Events (decided in the spec expansion): a task went late, a task is due today, an approval
-- waits for me, an unread mention. They travel through the unified notification engine and the
-- existing Web Push sender — no new channel, no new device registration.
--   * my_day_push_prefs (one row per person): a switch per box, all OFF by default, with a
--     version for If-Match. Quiet hours are NOT duplicated here: the sender obeys the personal
--     do-not-disturb (notif_user_quiet, migration 0583).
--   * my_day_push_due(limit): for the sender job, the browsers with unread in-app notifications
--     of the kinds that feed a switched-on box, newer than the subscription cursor. Kinds:
--     late = sla_negative_duration / idle_task_alert; awaiting_my_approval = approval_due /
--     assignment_request; mentions = mention. due_today has NO kind on main yet (the due-reminder
--     carrier is a separate open item); its switch is stored and the wiring follows when that
--     kind lands. One row per browser at most.
--   * Dedupe with the full screens: the sender shares the push cursor (last_notification_at) and
--     push_mark with the main sender, and the My Day pass runs first in the tick — a browser
--     pushed for My Day is not pushed again for the inbox in the same pass.
-- Mirror: db/sql/10562_my_day_push.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS my_day_push_prefs (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  boxes jsonb NOT NULL DEFAULT '{"late": false, "due_today": false, "awaiting_my_approval": false, "mentions": false}'::jsonb
    CHECK (jsonb_typeof(boxes) = 'object'),
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The caller's switches (defaults when no row yet).
CREATE OR REPLACE FUNCTION my_day_push_prefs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.my_day_push_prefs%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.my_day_push_prefs x WHERE x.user_id = a;
  RETURN jsonb_build_object('version', coalesce(p.version, 0),
    'boxes', jsonb_build_object(
      'late', coalesce((p.boxes ->> 'late')::boolean, false),
      'due_today', coalesce((p.boxes ->> 'due_today')::boolean, false),
      'awaiting_my_approval', coalesce((p.boxes ->> 'awaiting_my_approval')::boolean, false),
      'mentions', coalesce((p.boxes ->> 'mentions')::boolean, false)));
END $$;

-- Save the caller's switches (partial: keys not sent keep their value). A stale version is refused.
CREATE OR REPLACE FUNCTION my_day_push_prefs_set(p_boxes jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.my_day_push_prefs%ROWTYPE; clean jsonb := '{}'::jsonb; k text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_boxes IS NULL OR jsonb_typeof(p_boxes) <> 'object' THEN
    RAISE EXCEPTION 'my_day_push_prefs_set: boxes must be an object' USING ERRCODE = 'check_violation';
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_boxes) LOOP
    IF k NOT IN ('late', 'due_today', 'awaiting_my_approval', 'mentions') THEN
      RAISE EXCEPTION 'my_day_push_prefs_set: unknown box %', k USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_typeof(p_boxes -> k) IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'my_day_push_prefs_set: box % must be a boolean', k USING ERRCODE = 'check_violation';
    END IF;
    clean := clean || jsonb_build_object(k, p_boxes -> k);
  END LOOP;
  INSERT INTO public.my_day_push_prefs (user_id) VALUES (a) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO cur FROM public.my_day_push_prefs x WHERE x.user_id = a FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  UPDATE public.my_day_push_prefs SET boxes = jsonb_build_object(
      'late', coalesce((clean ->> 'late')::boolean, (cur.boxes ->> 'late')::boolean, false),
      'due_today', coalesce((clean ->> 'due_today')::boolean, (cur.boxes ->> 'due_today')::boolean, false),
      'awaiting_my_approval', coalesce((clean ->> 'awaiting_my_approval')::boolean, (cur.boxes ->> 'awaiting_my_approval')::boolean, false),
      'mentions', coalesce((clean ->> 'mentions')::boolean, (cur.boxes ->> 'mentions')::boolean, false)),
    version = cur.version + 1, updated_at = now() WHERE user_id = a;
  RETURN public.my_day_push_prefs();
END $$;

-- For the sender job (no actor): the browsers with unread, visible-in-time in-app notifications of
-- the kinds that feed a switched-on box, newer than their cursor, and not in quiet hours.
CREATE OR REPLACE FUNCTION my_day_push_due(p_limit integer)
RETURNS TABLE (sub_id uuid, endpoint text, p256dh text, auth text, newest timestamptz, n integer, box text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, s.endpoint, s.p256dh, s.auth, max(n.created_at), count(*)::int, min(b.box)
  FROM public.push_subscriptions s
  JOIN public.users u ON u.id = s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
  JOIN public.my_day_push_prefs p ON p.user_id = s.user_id
  CROSS JOIN (VALUES ('late'), ('due_today'), ('awaiting_my_approval'), ('mentions')) AS b(box)
  JOIN public.notifications n ON n.user_id = s.user_id AND n.channel = 'in_app' AND n.read_at IS NULL
       AND n.created_at > s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until <= now())
       AND n.kind = ANY (CASE b.box
            WHEN 'late' THEN ARRAY['sla_negative_duration', 'idle_task_alert']
            WHEN 'due_today' THEN ARRAY[]::text[]
            WHEN 'awaiting_my_approval' THEN ARRAY['approval_due', 'assignment_request']
            WHEN 'mentions' THEN ARRAY['mention'] END)
  WHERE (p.boxes ->> b.box)::boolean IS TRUE
    AND NOT public.notif_user_quiet(s.user_id)
  GROUP BY s.id, s.endpoint, s.p256dh, s.auth
  ORDER BY min(n.created_at) LIMIT greatest(1, least(p_limit, 200));
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['my_day_push_prefs()', 'my_day_push_prefs_set(jsonb,integer)', 'my_day_push_due(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE my_day_push_prefs OWNER TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON my_day_push_prefs TO pmis_definer;
  GRANT EXECUTE ON FUNCTION my_day_push_prefs(), my_day_push_prefs_set(jsonb, integer), my_day_push_due(integer) TO pmis_app;
  GRANT SELECT ON my_day_push_prefs TO pmis_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON my_day_push_prefs FROM pmis_app;
END $$;

GRANT SELECT, UPDATE ON public.my_day_push_prefs TO pmis_reset_owner;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_push_applied', 'workflow', NULL,
        jsonb_build_object('my_day_push', 'per-box push switches and my_day_push_due() added'),
        'Push notifications specific to the My Day page (migration 10562, C5-15, contract 0.15.10562).');
