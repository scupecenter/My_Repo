-- 202701021434_upload_max_mb: item 24 (upload policy, Instinct as tech lead). One more operational limit, upload.max_mb (Settings > Security > Limits, group media).
-- 0 (the default) means no change: every upload keeps the cap it has today (logo 256 KB, library 3 MB, company file 25 MB, documents 200 MB, snag photo 200 MB, Master import 5 MB ...).
-- A value above 0 can only LOWER those caps (in MB), never raise them; the API enforces it inside the multipart parser while the file streams to a temp file (ARCH46-24), never after buffering it in memory.
-- ARCH46-24 adds upload.max_concurrent (group media, default 4, 1..32: large uploads streaming at once, the excess refused 429) and ai.max_response_kb (group system, default 1024, 64..16384: one AI provider answer on the wire). Saved through the existing limits door (admin_set_ops_limits: audited, If-Match).
-- ops_limits_catalogue() is an accumulating function, patched in place and idempotently as in 0592. No table, no grant, no setting key.
-- Mirror: apps/api/prisma/migrations/202701021434_upload_max_mb/migration.sql (byte-identical).
-- ARC-03: ops limits as cat_ops_limit rows (ops_limits_catalogue reads the catalogue; converted in 202701021434_upload_max_mb).
INSERT INTO public.cat_ops_limit (key, grp, unit, default_value, min, max, step_up, removable, ord, attrs)
SELECT 'upload.max_mb', 'media', 'mb', 0, 0, 200, false, false,
       COALESCE((SELECT min(ord) FROM public.cat_ops_limit), 0) - 3,
       jsonb_build_object('key', 'upload.max_mb', 'group', 'media', 'unit', 'mb', 'default', 0, 'min', 0, 'max', 200)
ON CONFLICT (key) DO UPDATE SET grp = EXCLUDED.grp, unit = EXCLUDED.unit, default_value = EXCLUDED.default_value, min = EXCLUDED.min, max = EXCLUDED.max, attrs = EXCLUDED.attrs;
INSERT INTO public.cat_ops_limit (key, grp, unit, default_value, min, max, step_up, removable, ord, attrs)
SELECT 'upload.max_concurrent', 'media', 'entries', 4, 1, 32, false, false,
       COALESCE((SELECT min(ord) FROM public.cat_ops_limit), 0) - 2,
       jsonb_build_object('key', 'upload.max_concurrent', 'group', 'media', 'unit', 'entries', 'default', 4, 'min', 1, 'max', 32)
ON CONFLICT (key) DO UPDATE SET grp = EXCLUDED.grp, unit = EXCLUDED.unit, default_value = EXCLUDED.default_value, min = EXCLUDED.min, max = EXCLUDED.max, attrs = EXCLUDED.attrs;
INSERT INTO public.cat_ops_limit (key, grp, unit, default_value, min, max, step_up, removable, ord, attrs)
SELECT 'ai.max_response_kb', 'system', 'kb', 1024, 64, 16384, false, false,
       COALESCE((SELECT min(ord) FROM public.cat_ops_limit), 0) - 1,
       jsonb_build_object('key', 'ai.max_response_kb', 'group', 'system', 'unit', 'kb', 'default', 1024, 'min', 64, 'max', 16384)
ON CONFLICT (key) DO UPDATE SET grp = EXCLUDED.grp, unit = EXCLUDED.unit, default_value = EXCLUDED.default_value, min = EXCLUDED.min, max = EXCLUDED.max, attrs = EXCLUDED.attrs;
