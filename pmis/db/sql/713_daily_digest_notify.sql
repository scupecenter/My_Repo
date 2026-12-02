-- 0714: daily digest of what changed for me (data-entry item 12), IN-APP NOTIFICATION ONLY (plan docs/plans/2026-11-28-daily-digest.md).
--
-- WHAT. daily_digest_notify(p_day) writes ONE in-app notification per person for the day p_day (default: today in the
-- calendar time zone), from the daily job once the notification-policy digest hour has come in the policy time zone
-- (jobs.service, the same due block as weekly_digest_notify). The text counts what landed for the person in the 24 hours
-- before the run: mentions, assignments, approval notices and everything else, plus the items whose ball is in their
-- court right now. It changes no task, assignment, approval or date.
-- WHO. Every active user (not deleted, not break-glass). A person with nothing new and nothing waiting gets nothing.
-- QUIET HOURS. The digest is an in-app bell entry, which never interrupts. Personal do-not-disturb windows already hold
-- MAIL during quiet hours (the quiet_mail decision, migration 0582); when an admin lists the kind daily_digest in
-- mail.notification_kinds the mailed copy passes through the same decision unchanged.
-- E-MAIL. mail_kind_catalogue() is patched IN PLACE from its stored text (idempotent, the migration 0363 pattern) so the
-- kind daily_digest can be listed in mail.notification_kinds (Settings, Alerts, Mail). It is NOT mailed by default.
-- SAFE TO REPEAT. One notification per person per day (the title carries the date, the weekly_digest_notify pattern).
-- Returns the number written (an integer, never void).

CREATE OR REPLACE FUNCTION daily_digest_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); n integer := 0;
BEGIN
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  SELECT s.user_id, 'in_app', 'daily_digest',
         'Daily digest for ' || to_char(d, 'YYYY-MM-DD'),
         s.new_n::text || ' new since the last digest: ' || s.mention_n::text || ' mention(s), '
           || s.assign_n::text || ' assignment(s), ' || s.appr_n::text || ' approval notice(s), '
           || s.other_n::text || ' other.'
           || CASE WHEN s.wait_n > 0 THEN ' ' || s.wait_n::text || ' item(s) have the ball in your court right now.' ELSE '' END,
         '/notifications', 'sites'
  FROM (
    SELECT u.id AS user_id,
           count(nt.id)::int AS new_n,
           count(nt.id) FILTER (WHERE nt.kind = 'mention')::int AS mention_n,
           count(nt.id) FILTER (WHERE nt.kind IN ('task_assigned', 'reassigned', 'no_holder'))::int AS assign_n,
           count(nt.id) FILTER (WHERE nt.kind IN ('approval_due', 'task_returned', 'task_rejected', 'task_approved'))::int AS appr_n,
           count(nt.id) FILTER (WHERE nt.kind NOT IN ('mention', 'task_assigned', 'reassigned', 'no_holder',
                                                      'approval_due', 'task_returned', 'task_rejected', 'task_approved'))::int AS other_n,
           ((SELECT count(*) FROM public.task_instances t
              WHERE t.ball_in_court_user_id = u.id AND t.state::text IN ('in_review', 'in_approval'))
          + (SELECT count(*) FROM public.register_records r
              WHERE r.ball_in_court_user_id = u.id AND r.state IN ('in_review', 'in_approval') AND r.voided_at IS NULL))::int AS wait_n
    FROM public.users u
    LEFT JOIN public.notifications nt ON nt.user_id = u.id AND nt.channel = 'in_app'
      AND nt.created_at >= now() - interval '24 hours'
      AND nt.kind NOT IN ('daily_digest', 'weekly_digest', 'approval_digest')
    WHERE u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    GROUP BY u.id
  ) s
  WHERE (s.new_n > 0 OR s.wait_n > 0)
    AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = s.user_id AND x.kind = 'daily_digest'
                    AND x.title = 'Daily digest for ' || to_char(d, 'YYYY-MM-DD'));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- the mail kind catalogue gains daily_digest (patched in place, the migration 0363 pattern); still not mailed until an admin lists it
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('mail_kind_catalogue()'::regprocedure);
  IF def NOT LIKE '%daily_digest%' THEN
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''daily_digest''\\1]) WITH ORDINALITY');
    IF def LIKE '%daily_digest%' THEN EXECUTE def; END IF;
  END IF;
END $$;

GRANT SELECT ON users, task_instances, register_records, notifications TO pmis_definer;
GRANT INSERT ON notifications TO pmis_definer;
