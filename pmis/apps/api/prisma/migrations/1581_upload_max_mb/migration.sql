-- 1581_upload_max_mb: item 24 (upload policy, Instinct as tech lead, approved by Ahmed through main 2026-12-01 19:35). One more operational limit, upload.max_mb (Settings > Security > Limits, group media).
-- 0 (the default) means no change: every upload keeps the cap it has today (logo 256 KB, library 3 MB, company file 25 MB, documents 200 MB, snag photo 200 MB, Master import 5 MB ...).
-- A value above 0 can only LOWER those caps (in MB), never raise them; the API checks it in one shared interceptor after the file is read. Saved through the existing limits door (admin_set_ops_limits: audited, If-Match).
-- ops_limits_catalogue() is an accumulating function, patched in place and idempotently as in 0592. No table, no grant, no setting key.
-- Mirror: apps/api/prisma/migrations/1581_upload_max_mb/migration.sql (byte-identical).
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''upload.max_mb'', ''group'', ''media'', ''unit'', ''mb'', ''default'', 0, ''min'', 0, ''max'', 200),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('upload.max_mb' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;
