-- 9487_definer_doors (tighten only): the door rule on two definer functions that are granted to the application role, and a grant-gate reason on a third.
--   1. link_triggers_run (0629) and alert_rule_notify (0342, latest body 8202, nine arguments with p_only_users): a signed-in person or the signed job (via = job with a
--      job_name); a bare session is refused. The real callers sign: JobsService runs link_triggers_run through JobRunsService.run ('link_triggers').
--   2. email_in_receive (0901): grant-gate reason comment; the webhook authenticates by the sha256 token match inside the function.
-- Bodies are patched in place on their stored text (wave6 restack: the carrier's CREATE OR REPLACE copies of the old bodies would
-- have reverted every later change to these functions, e.g. the per-proposal notification guard of 8012); signatures, ownership
-- and grants unchanged. Idempotent: a function already carrying its 9487 marker is skipped; a missing BEGIN anchor raises.
-- Mirror: db/sql/9487_definer_doors.sql (kept identical to prisma/migrations/9487_definer_doors/migration.sql).

SELECT set_config('app.region_ids', '*', true);

DO $patch$
DECLARE
  def text;
  pos integer;
  door text := $d$
  -- door rule (9487, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy() AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION '%s: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;$d$;
BEGIN
  def := pg_get_functiondef('public.link_triggers_run()'::regprocedure);
  IF position('door rule (9487' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'link_triggers_run: the BEGIN anchor was not found'; END IF;
    def := left(def, pos + 6) || format(door, 'link_triggers_run') || substr(def, pos + 7);
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.alert_rule_notify(uuid,text,text,integer,jsonb,jsonb,text,text,uuid[])'::regprocedure);
  IF position('door rule (9487' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'alert_rule_notify: the BEGIN anchor was not found'; END IF;
    def := left(def, pos + 6) || format(door, 'alert_rule_notify') || substr(def, pos + 7);
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.email_in_receive(text,text,text,text,text,text,text,text)'::regprocedure);
  IF position('grant-gate (9487)' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'email_in_receive: the BEGIN anchor was not found'; END IF;
    def := left(def, pos + 6)
        || E'\n  -- grant-gate (9487): the inbound-mail webhook authenticates by the sha256 token match inside this function; there is no signed-in person or job context to check.\n'
        || substr(def, pos + 7);
    EXECUTE def;
  END IF;
END $patch$;
