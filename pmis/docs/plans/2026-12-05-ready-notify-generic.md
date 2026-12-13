# G10: generic ready notices (migration 4216)

Before: one hard-coded notice (Procurement scope optical fiber to the optical fiber holders, 0174 folded into `p4b_contractors_on_approved` by 1369).
Now: setting `registers.ready_notify` (rules: source register, optional `{field, equals}`, target register, enabled, message_key), reader `ready_notify_json()`, writer `admin_save_ready_notify` (admin.settings edit, reason, If-Match, validated, audited), and `reg_ready_notify_apply(id)` called from the existing host trigger function. No new trigger, table, grant or permission; the host WHEN is widened to every approval (the function returns at once when no rule matches).

Guards kept: seeding, historical direct approval, site known, never the approving person; holders from the Matrix. A target register with one record per site is skipped when the site already has a current record there (as 0174 did for optical fiber); a register with many records per site has no such test.

Seed: Optical fiber rule on (behaviour unchanged), warehouse, quality, dismantle, issues off. Write-time fill: five derive.rules rows proposed off (invoices PR, PO, contractor; meetings contractor; contract_boq contractor), show mode, nothing stored. Storing them is G11.

Tests: static shape test; SQL on PG16 (optical fiber notice once, no self-notice, non-optical-fiber silent, enabled warehouse rule notifies, existing optical fiber record suppresses, validation errors); web test for the Settings screen.
