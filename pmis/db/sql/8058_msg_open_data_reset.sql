-- 8058 msg_open data reset: classify the four tables of migration 8056 (message_attachments, message_links, message_versions,
-- message_reads) as KEEP like their messages siblings (0011: messages, message_threads, message_participants are append-only and
-- kept). Without a row in data_reset_plan() the coverage guard of data_reset_core refuses any reset ("tables without a decision").
-- House pattern (0370): the stored function text of data_reset_plan is patched in place (idempotent), never rebuilt; the anchor
-- must be found exactly once.

DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_attachments' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'message_attachments', 'message_links', 'message_versions', 'message_reads',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern, as 4267 and 2640).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_attachments, public.message_links, public.message_versions, public.message_reads TO pmis_reset_owner;
  END IF;
END $$;
