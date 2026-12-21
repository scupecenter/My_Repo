-- 9474_bi_feed_audit_read_door (contract 0.15.9474): bi_feed_audit_read (1701) is granted to the app role and runs as its owner, so it now proves a signed-in actor
-- in its own body. Mirror: db/sql/9474_bi_feed_audit_read_door.sql (kept identical).
--
-- Tighten-only: no table, no grant, no permission key. A call without a signed-in person is refused. The signed-in feed reader is unchanged.

-- Patches the stored function text (1701 stays as merged), never replaces the whole function.
-- Idempotent: nothing happens when the proof is already there. It raises unless the anchor line is found exactly once.
DO $$
DECLARE def text; new_def text; anchor text; hits integer;
BEGIN
  def := pg_get_functiondef('public.bi_feed_audit_read(text,integer,integer,uuid)'::regprocedure);
  IF position('app_actor() IS NULL' IN def) > 0 THEN RETURN; END IF;
  anchor := E'BEGIN\n  IF p_dataset IS NULL';
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'bi_feed_audit_read: expected one anchor, found %', hits; END IF;
  new_def := replace(def, anchor, E'BEGIN\n  IF public.app_actor() IS NULL THEN RAISE EXCEPTION ''no signed-in actor'' USING ERRCODE = ''insufficient_privilege''; END IF;  -- door rule\n  IF p_dataset IS NULL');
  EXECUTE new_def;
END $$;
