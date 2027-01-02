-- 202701021803_push_mark_door_proof: push_mark (the sender's result of one push) needs the signed web_push job context (door rule).
--
-- WHY. push_mark is executable by the application role and had no check in the body: any session could move a browser's cursor, count a failure or delete a
-- push subscription of another person. Its only caller is PushService.sendDue, which already signs the web_push job for push_due (9464).
--
-- WHAT THIS CHANGES. One guard at the top of the body; nothing else. The live definition is patched in place with pg_get_functiondef. Tighten only.
-- Mirror: db/sql/202701021803_push_mark_door_proof.sql (kept identical to prisma/migrations/202701021803_push_mark_door_proof/migration.sql).

DO $$
DECLARE
  def text;
  msg text := 'push_mark: the signed web_push job context is required';
BEGIN
  def := pg_get_functiondef('public.push_mark(uuid,timestamptz,text)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '9470: push_mark not found'; END IF;
  IF position(msg IN def) > 0 THEN RETURN; END IF; -- already guarded
  IF def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9470: push_mark is not plpgsql'; END IF;
  def := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n  IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''web_push'' THEN\n    RAISE EXCEPTION ''' || msg || E''' USING ERRCODE = ''insufficient_privilege'';\n  END IF;\n');
  EXECUTE def;
END $$;
