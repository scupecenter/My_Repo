-- 4279_f8_grid_power_derive_link: F8 — grid power's derive rules ignore grid power's own declared link (fix link_field).
-- Mirror: db/sql/4279_f8_grid_power_derive_link.sql (kept byte-identical).
--
-- F8 (deep-review-52-execute-list, area-4 triggers; registers review G-B12): grid-power.procurement_record_id -> procurement IS
-- declared (1080:19, sort 1200), but both grid-power derive rules seed with "link_field": null, "site_fallback": false (0363:14),
-- so derive_values() matches ANY latest approved procurement record of the same site (ORDER BY approved_at DESC LIMIT 1), never
-- the record the grid-power row links to. Every other procurement derive rule uses its link (optical-fiber / car_dispatcher /
-- financial_advances -> procurement_record_id; warehouse / quality / issues -> procurement_order_id). On a site with more than
-- one approved procurement record, grid power can display another order's contractor / PR No. than the one it names.
-- Fix: the two grid-power rules now read through the declared link (link_field "procurement_record_id", mirroring the optical-fiber rules),
-- with the same-site record only as a fallback (site_fallback true). One settings change, no code: the value shown is the
-- linked order's, or the latest same-site approved order's when the row names no order.
-- The patch edits the two grid-power rules of the CURRENT derive.rules value in place — every other rule (including rules added by
-- later migrations) is kept untouched — and bumps the setting version by one only when something changed. If a grid-power rule is
-- missing entirely it is added in its canonical 0363 shape, fixed; if the setting row itself is missing, the 0363 set is
-- seeded with the grid-power rules already fixed. Re-running changes nothing.
-- Additive and idempotent.

DO $$
DECLARE
  cur jsonb;
  rules jsonb;
  r jsonb;
  patched jsonb := '[]'::jsonb;
  changed boolean := false;
  have_contractor boolean := false;
  have_pr_no boolean := false;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'derive.rules' FOR UPDATE;
  IF cur IS NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('derive.rules',
            '{"version":0,"rules":[{"key":"gecol_procurement_contractor","enabled":true,"target_register":"gecol","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_record_id","site_fallback":true},{"key":"hlc_procurement_contractor","enabled":true,"target_register":"hlc","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_record_id","site_fallback":true},{"key":"car_dispatcher_procurement_contractor","enabled":true,"target_register":"car_dispatcher","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_record_id","site_fallback":false},{"key":"car_dispatcher_procurement_pr_no","enabled":true,"target_register":"car_dispatcher","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_record_id","site_fallback":false},{"key":"financial_advances_procurement_contractor","enabled":true,"target_register":"financial_advances","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_record_id","site_fallback":false},{"key":"financial_advances_procurement_pr_no","enabled":true,"target_register":"financial_advances","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_record_id","site_fallback":false},{"key":"warehouse_procurement_contractor","enabled":true,"target_register":"warehouse","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_order_id","site_fallback":false},{"key":"warehouse_procurement_pr_no","enabled":true,"target_register":"warehouse","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_order_id","site_fallback":false},{"key":"quality_procurement_contractor","enabled":true,"target_register":"quality","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_order_id","site_fallback":false},{"key":"quality_procurement_pr_no","enabled":true,"target_register":"quality","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_order_id","site_fallback":false},{"key":"issues_procurement_contractor","enabled":true,"target_register":"issues","output":"procurement_contractor","source_register":"procurement","source":"external_party","link_field":"procurement_order_id","site_fallback":false},{"key":"issues_procurement_pr_no","enabled":true,"target_register":"issues","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_order_id","site_fallback":false},{"key":"gecol_procurement_pr_no","enabled":true,"target_register":"gecol","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_record_id","site_fallback":true},{"key":"hlc_procurement_pr_no","enabled":true,"target_register":"hlc","output":"procurement_pr_no","source_register":"procurement","source":"pr_no","link_field":"procurement_record_id","site_fallback":true}]}'::jsonb,
            'Cross-register derive rules: a value a register shows from another register, computed on read, only the configured value (see migration 0363).',
            now());
    RETURN;
  END IF;
  rules := cur -> 'rules';
  IF jsonb_typeof(rules) <> 'array' THEN RETURN; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(rules) LOOP
    IF r ->> 'key' IN ('gecol_procurement_contractor', 'gecol_procurement_pr_no') THEN
      IF r ->> 'key' = 'gecol_procurement_contractor' THEN have_contractor := true; ELSE have_pr_no := true; END IF;
      IF (r ->> 'link_field') IS DISTINCT FROM 'procurement_record_id' OR coalesce((r ->> 'site_fallback')::boolean, false) IS DISTINCT FROM true THEN
        r := jsonb_set(jsonb_set(r, '{link_field}', '"procurement_record_id"'::jsonb), '{site_fallback}', 'true'::jsonb);
        changed := true;
      END IF;
    END IF;
    patched := patched || r;
  END LOOP;
  IF NOT have_contractor THEN
    patched := patched || '{"key": "gecol_procurement_contractor", "enabled": true, "target_register": "gecol", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": true}'::jsonb;
    changed := true;
  END IF;
  IF NOT have_pr_no THEN
    patched := patched || '{"key": "gecol_procurement_pr_no", "enabled": true, "target_register": "gecol", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": true}'::jsonb;
    changed := true;
  END IF;
  IF changed THEN
    UPDATE public.settings
       SET value = jsonb_build_object('version', coalesce((cur ->> 'version')::int, 0) + 1, 'rules', patched),
           updated_at = now()
     WHERE key = 'derive.rules';
  END IF;
END $$;
