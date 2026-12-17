-- 4832_gecol_read_from_order: The grid-power register reads the PR number and the contractor from the linked procurement order (FINAL-R3, remove double entry).
-- Stacked on 1080 (gecol.procurement_record_id). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/4832_gecol_read_from_order.sql (kept identical to prisma/migrations/4832_gecol_read_from_order/migration.sql).
--
-- Grid-power rows type pr_no and contractor by hand although both already sit on the procurement order (double entry). Two changes, both reusing what exists:
--   1. The two seeded grid-power derive rules (0363) now read from the LINKED order first (1080's procurement_record_id); a grid-power row with no link keeps today's
--      behaviour (the latest approved order of the same site), so nothing that shows today disappears. The rules setting version is bumped so a concurrent
--      Settings edit fails its If-Match instead of silently overwriting.
--   2. The typed fields gecol.pr_no and gecol.contractor become derived (read_only in the record fields answer, 0019's `derived` flag), so they are never
--      typed twice. Values already stored stay; the shown value comes from the derive output (procurement_pr_no / procurement_contractor, 0363/0.15.90).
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
WHERE register_key = 'gecol' AND code IN ('pr_no', 'contractor');
