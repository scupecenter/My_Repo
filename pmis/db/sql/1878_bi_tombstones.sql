-- 1878_bi_tombstones: the bi_tombstone_record door change and the data-reset keep re-applied as a follow-up migration
-- (1842 is applied and forward-only; the in-place edit is renumbered to 1878). The door now proves a signed-in person or
-- the signed bi_feed job inside the database; bi_tombstones stays on the reset keep list and granted to pmis_reset_owner.
-- Mirror: db/sql/1878_bi_tombstones.sql (kept identical to prisma/migrations/1878_bi_tombstones/migration.sql).
--
-- Tighten-only door patch: patches the stored function text (1842 stays as merged), never replaces the whole function.
-- Idempotent: nothing happens when the proof is already there. It raises unless the anchor line is found exactly once.
DO $patch$
DECLARE def text; new_def text; anchor text; hits integer;
BEGIN
  def := pg_get_functiondef('public.bi_tombstone_record(text,text,integer)'::regprocedure);
  IF position('a signed-in person or the signed job' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$IF public.app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed' THEN RAISE EXCEPTION 'not the bi_feed job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job$a$;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'bi_tombstone_record: expected one anchor, found %', hits; END IF;
  new_def := replace(def, anchor, $a$-- in-DB proof: a signed-in person or the signed job 'bi_feed' (the feed's own writer); no session and any other job are refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'bi_feed' THEN
    RAISE EXCEPTION 'permission denied: a signed-in session or the signed bi_feed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;$a$);
  EXECUTE new_def;
END $patch$;

-- data reset: a log of the feed's deletions (KEEP), patched in place into data_reset_plan() (0361 pattern); pmis_reset_owner gets its grants
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''bi_tombstones''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''bi_tombstones''');
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.bi_tombstones TO pmis_reset_owner;
