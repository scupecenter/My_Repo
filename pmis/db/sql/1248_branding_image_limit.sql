-- 1248_branding_image_limit: the branding image size joins the operational limits (Settings deep review item 7).
-- Mirror: apps/api/prisma/migrations/1248_branding_image_limit/migration.sql (kept byte-identical).
--
-- WHY. The workspace logo and the sign-in background images were capped at 256 KiB by numbers in the code and the database (the upload doors, the
-- service and a table constraint). A System Admin could not see or change the cap. It now lives in the guarded setting ops.limits as
-- branding.image_max_kb, edited in Settings > Security > Limits like every operational limit (0402). The default is 256, the number the code used
-- before, so nothing changes until an admin changes a value.
--
-- WHAT THIS ADDS.
--   1. One key in ops_limits_catalogue(): an accumulating function, patched in place, anchored on the first key of its list, and idempotent (the
--      pattern of 0563, 0571 and 0531).
--   2. The table constraint on ui_assets.bytes becomes the hard ceiling of the store (2048 KiB, the catalogue maximum); the setting governs inside
--      the range.
--   3. admin_put_ui_asset reads ops_limit('branding.image_max_kb') instead of the literal (patched in place, idempotent), and its message names the
--      limit in force. The API services read the value through the 30-second ops-limits cache, so a change applies within 30 seconds.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

-- 1. The limit
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''branding.image_max_kb'', ''group'', ''media'', ''unit'', ''kilobytes'', ''default'', 256, ''min'', 32, ''max'', 2048),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('branding.image_max_kb' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- 2. The hard ceiling of the store (the setting governs inside the range)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ui_assets_bytes_check' AND pg_get_constraintdef(oid) LIKE '%262144%') THEN
    ALTER TABLE public.ui_assets DROP CONSTRAINT ui_assets_bytes_check;
    ALTER TABLE public.ui_assets ADD CONSTRAINT ui_assets_bytes_check CHECK (octet_length(bytes) BETWEEN 1 AND 2097152);
  END IF;
END $$;

-- 3. The door reads the limit (patched in place)
DO $$
DECLARE
  d text;
  old text := 'IF octet_length(p_bytes) > 262144 THEN PERFORM public.wfe_err1(''/file'', ''invalid'', ''The logo must be 256 KiB at most.''); END IF;';
  new text := 'IF octet_length(p_bytes) > public.ops_limit(''branding.image_max_kb'') * 1024 THEN PERFORM public.wfe_err1(''/file'', ''invalid'', ''The image must be '' || public.ops_limit(''branding.image_max_kb'') || '' KiB at most.''); END IF;';
BEGIN
  d := pg_get_functiondef('public.admin_put_ui_asset(text, text, bytea, text, integer)'::regprocedure);
  IF position('branding.image_max_kb' IN d) > 0 THEN RETURN; END IF;
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'admin_put_ui_asset: the 256 KiB check was not found'; END IF;
  EXECUTE replace(d, old, new);
END $$;
