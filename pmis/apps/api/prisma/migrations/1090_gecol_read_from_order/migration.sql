-- 1090_gecol_read_from_order: GECOL reads the order's PR number and the contractor from the linked procurement order (FINAL-R3, remove double entry).
-- Stacked on 1080 (gecol.procurement_record_id). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/1090_gecol_read_from_order.sql (kept identical to prisma/migrations/1090_gecol_read_from_order/migration.sql).
--
-- GECOL rows type pr_no and contractor by hand although both already sit on the procurement order (double entry). Two changes, both reusing what exists:
--   1. The two seeded GECOL derive rules (0363) now read from the LINKED order first (1080's procurement_record_id); a GECOL row with no link keeps today's
--      behaviour (the latest approved order of the same site), so nothing that shows today disappears. The rules setting version is bumped so a concurrent
--      Settings edit fails its If-Match instead of silently overwriting.
--   2. The typed field gecol.contractor becomes derived (read_only in the record fields answer, 0019's `derived` flag), so it is never typed twice; a typed
--      value is refused (422 field_read_only). Values already stored stay; the shown value comes from the derive output (procurement_contractor, 0363/0.15.90).
--      gecol.pr_no is NOT changed: it is the GECOL request's own required number (its duplicate warning is wired to it), a different number from the order's
--      PR number, which shows beside it read-only as procurement_pr_no.
-- Reuses: the derive engine (0363), the record-fields read_only flag (0019), the link of 1080. No new mechanism.
SELECT set_config('app.region_ids', '*', true);

UPDATE settings
SET value = jsonb_set(
      jsonb_set(value, '{rules}', (
        SELECT jsonb_agg(
          CASE WHEN r ->> 'key' IN ('gecol_procurement_contractor', 'gecol_procurement_pr_no')
               THEN r || '{"link_field": "procurement_record_id", "site_fallback": true}'::jsonb
               ELSE r END)
        FROM jsonb_array_elements(value -> 'rules') r), true),
      '{version}', to_jsonb(coalesce((value ->> 'version')::int, 0) + 1), true),
    updated_at = now()
WHERE key = 'derive.rules'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(value -> 'rules') r WHERE r ->> 'key' = 'gecol_procurement_contractor');

UPDATE register_fields SET derived = true
WHERE register_key = 'gecol' AND code = 'contractor';
