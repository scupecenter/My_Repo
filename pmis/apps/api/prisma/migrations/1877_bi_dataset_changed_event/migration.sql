-- 1877_bi_dataset_changed_event: the bi_dataset_changed_emit door change re-applied as a follow-up migration
-- (1841 is applied and forward-only; the in-place edit is renumbered to 1877). The door now proves a signed-in person
-- or the signed bi_feed job inside the database; a call with no session and no (or another) job is refused, and the
-- signed bi_feed job's writes are unchanged.
-- Mirror: db/sql/1877_bi_dataset_changed_event.sql (kept identical to prisma/migrations/1877_bi_dataset_changed_event/migration.sql).
--
-- Tighten-only: no table, no grant, no permission key. Patches the stored function text (1841 stays as merged), never
-- replaces the whole function. Idempotent: nothing happens when the proof is already there. It raises unless the anchor
-- line is found exactly once.
DO $patch$
DECLARE def text; new_def text; anchor text; hits integer;
BEGIN
  def := pg_get_functiondef('public.bi_dataset_changed_emit(text)'::regprocedure);
  IF position('a signed-in person or the signed job' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$IF public.app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed' THEN RAISE EXCEPTION 'not the bi_feed job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job$a$;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'bi_dataset_changed_emit: expected one anchor, found %', hits; END IF;
  new_def := replace(def, anchor, $a$-- in-DB proof: a signed-in person or the signed job 'bi_feed' (the feed's own writer); no session and any other job are refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'bi_feed' THEN
    RAISE EXCEPTION 'permission denied: a signed-in session or the signed bi_feed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;$a$);
  EXECUTE new_def;
END $patch$;
