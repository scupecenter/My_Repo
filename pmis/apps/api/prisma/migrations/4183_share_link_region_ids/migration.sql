-- 4183: gap 32 (part 2). The region of a dashboard share link is a row of `regions`, not the literal 1 to 7.
-- Mirror of this file: apps/api/prisma/migrations/4183_share_link_region_ids/migration.sql (kept byte-identical).
-- WHAT. dashboard_share_params_ok (0561) is replaced with the same body; only the region_id test changed: one or two digits and a row of `regions`
-- (a region added in Lists can be shared). The function is now STABLE (it reads a table); owner and grants are unchanged by CREATE OR REPLACE.
-- Regions 1 to 7 behave as before. No table, no column, no permission change.

CREATE OR REPLACE FUNCTION dashboard_share_params_ok(p jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT p IS NOT NULL AND jsonb_typeof(p) = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN
           ('ref_date','region_id','cluster_code','scenario','stream','view','exclude_overrides'))
     AND (p ->> 'ref_date' IS NULL OR p ->> 'ref_date' ~ '^\d{4}-\d{2}-\d{2}$')
     AND (p ->> 'region_id' IS NULL OR p ->> 'region_id' ~ '^([1-9]|[1-9][0-9])$' AND EXISTS (SELECT 1 FROM public.regions r WHERE r.id = (p ->> 'region_id')::int))
     AND (p ->> 'cluster_code' IS NULL OR char_length(p ->> 'cluster_code') BETWEEN 1 AND 40)
     AND (p ->> 'scenario' IS NULL OR p ->> 'scenario' = ANY (ARRAY['new_build','expansion','hot_swap','cold_swap','relocation']))
     AND (p ->> 'stream' IS NULL OR p ->> 'stream' ~ '^[A-Z][A-Z0-9_]{1,30}$')
     AND (p ->> 'view' IS NULL OR char_length(p ->> 'view') BETWEEN 1 AND 40)
     AND (p ->> 'exclude_overrides' IS NULL OR p ->> 'exclude_overrides' = ANY (ARRAY['true','false','1','0']))
$$;
