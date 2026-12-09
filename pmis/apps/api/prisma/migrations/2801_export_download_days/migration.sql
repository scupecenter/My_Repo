-- Migration 2801: the download lifetime of a finished export is an Ops limit (export.download_days, days, default 7,
-- the number the system used before, min 1 max 30) instead of a hard-coded 7 days in doc_job_update. Settings > Security >
-- Limits shows and edits it with the others (reason, step-up, audit). No table, column, permission key or role.

-- The catalogue is an accumulating function: it is patched in place (anchored, idempotent), never rebuilt from an old copy, so keys other migrations added stay.
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''idempotency.max_entries''';
  entry text := E'jsonb_build_object(''key'', ''export.download_days'', ''group'', ''exports'', ''unit'', ''days'', ''default'', 7, ''min'', 1, ''max'', 30),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('export.download_days' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the anchor key was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;


-- doc_job_update is patched by its stored text (the literal 7 days becomes the limit); owner, grants and the rest of its body stay.
-- Order-independent: when another migration already replaced the literal (the other export-lifetime setting), this one leaves the function alone.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.doc_job_update(uuid, text, numeric, integer, bigint, text, text)'::regprocedure);
  IF position('export.download_days' IN d) > 0 THEN RETURN; END IF;
  IF position('now() + interval ''7 days''' IN d) = 0 THEN RAISE NOTICE 'doc_job_update: the 7 days literal is already replaced by another migration, left alone'; RETURN; END IF;
  EXECUTE replace(d, 'now() + interval ''7 days''', 'now() + (public.ops_limit(''export.download_days'') || '' days'')::interval');
END $$;
