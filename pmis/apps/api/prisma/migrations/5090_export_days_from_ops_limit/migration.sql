-- 5090_export_days_from_ops_limit (contract 0.15.5090, settings review item 6): how many days a finished zip export stays available is the Ops limit export.download_days (Settings > Security > Limits), the one place for this number.
-- Mirror: db/sql/5090_export_days_from_ops_limit.sql (kept identical).
--
-- Why: the 7 days sat in doc_job_update (migration 037). Other branches made the same number a setting too; one authoritative knob was chosen: the Ops limit. files.limits gets no export number, so Settings shows it once.
-- The default stays 7 (min 1, max 30), so nothing changes until an admin saves another number. No table, no new setting key, no permission key, no role.
-- Both steps are patches of the stored function text, anchored and idempotent, and order-independent with the other migrations that register the same limit (they skip when it is already there).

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

-- doc_job_update: the literal 7 days becomes the limit; owner, grants and the rest of its body stay.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.doc_job_update(uuid, text, numeric, integer, bigint, text, text)'::regprocedure);
  IF position('export.download_days' IN d) > 0 THEN RETURN; END IF;
  IF position('now() + interval ''7 days''' IN d) = 0 THEN RAISE NOTICE 'doc_job_update: the 7 days literal is already replaced by another migration, left alone'; RETURN; END IF;
  EXECUTE replace(d, 'now() + interval ''7 days''', 'now() + (public.ops_limit(''export.download_days'') || '' days'')::interval');
END $$;
