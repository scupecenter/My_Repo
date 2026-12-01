-- 1007_notification_digest_frequency (FINAL-T5 (a), contract 0.15.1009): a personal choice of the digests. Spec: docs/plans/specs/final-t5-digest-quiet-hours-escalation.md (#1478).
-- Mirror: db/sql/1007_notification_digest_frequency.sql (kept byte-identical).
--
-- notification_user_prefs.digest_frequency: default (today's behaviour: the daily digest and the weekly summary), daily (the daily digest only), weekly (the weekly summary only),
-- off (neither). The digest functions keep writing the one in-app notice per person; they only skip a person who chose otherwise. The approval digest (0362) is not a digest of
-- activity and is unchanged. The choice is the person's own row, saved with the existing PUT /me/notification-prefs; the administrator switch that turns personal settings off
-- turns it off too. No new table, endpoint, grant or permission.

ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS digest_frequency text NOT NULL DEFAULT 'default';
ALTER TABLE notification_user_prefs DROP CONSTRAINT IF EXISTS notification_user_prefs_digest_frequency_ck;
ALTER TABLE notification_user_prefs ADD CONSTRAINT notification_user_prefs_digest_frequency_ck CHECK (digest_frequency IN ('default', 'daily', 'weekly', 'off'));

-- Does this person want this digest ('daily' or 'weekly')? True when they never chose, or when personal settings are switched off by the administrator.
CREATE OR REPLACE FUNCTION notif_digest_wanted(p_user uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN true
              ELSE coalesce((SELECT CASE x.digest_frequency WHEN 'off' THEN false WHEN 'daily' THEN p_kind = 'daily' WHEN 'weekly' THEN p_kind = 'weekly' ELSE true END
                               FROM public.notification_user_prefs x WHERE x.user_id = p_user), true) END
$$;

-- The two digest functions skip a person who chose otherwise (patched in place from the stored text, asserted once, idempotent).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.daily_digest_notify(date)'::regprocedure);
  IF position('notif_digest_wanted' IN def) = 0 THEN
    n := 'WHERE (s.new_n > 0 OR s.wait_n > 0)';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'daily_digest_notify: the filter is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, n || E'\n    AND public.notif_digest_wanted(s.user_id, ''daily'')');
  END IF;
  def := pg_get_functiondef('public.weekly_digest_notify(date)'::regprocedure);
  IF position('notif_digest_wanted' IN def) = 0 THEN
    n := E'  WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = s.user_id AND nt.kind = ''weekly_digest''';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'weekly_digest_notify: the filter is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, E'  WHERE public.notif_digest_wanted(s.user_id, ''weekly'') AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = s.user_id AND nt.kind = ''weekly_digest''');
  END IF;
END $$;

-- The person's own choice (their row only; the same switch-off by the administrator as the other personal doors). NULL changes nothing.
CREATE OR REPLACE FUNCTION notif_my_digest_set(p_freq text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'personal notification settings are switched off by the administrator' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_freq IS NULL THEN RETURN NULL; END IF;
  IF p_freq NOT IN ('default', 'daily', 'weekly', 'off') THEN RAISE EXCEPTION 'unknown digest choice' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.notification_user_prefs (user_id, digest_frequency) VALUES (a, p_freq) ON CONFLICT (user_id) DO UPDATE SET digest_frequency = EXCLUDED.digest_frequency;
  RETURN p_freq;
END $$;

-- notif_my_prefs() also returns the choice.
DO $$
DECLARE def text; n text := E'''snooze_until'', p.snooze_until,';
BEGIN
  def := pg_get_functiondef('public.notif_my_prefs()'::regprocedure);
  IF position('digest_frequency' IN def) = 0 THEN
    IF (length(def) - length(replace(def, n, ''))) / length(n) <> 1 THEN RAISE EXCEPTION 'notif_my_prefs: the snooze entry is not there exactly once'; END IF;
    EXECUTE replace(def, n, n || E' ''digest_frequency'', coalesce(p.digest_frequency, ''default''),');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_digest_wanted(uuid,text)', 'notif_my_digest_set(text)', 'notif_my_prefs()', 'daily_digest_notify(date)', 'weekly_digest_notify(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON notification_user_prefs TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_my_digest_set(text), notif_my_prefs(), daily_digest_notify(date), weekly_digest_notify(date) TO pmis_app;
  END IF;
END $$;
