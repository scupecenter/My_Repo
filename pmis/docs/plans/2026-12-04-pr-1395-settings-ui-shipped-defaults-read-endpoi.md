# Plan note for PR #1395: Settings UI: shipped-defaults read endpoint, non-default dot and chip for mapped sections

Extracted from the diff against `settings-ui/phase6-layout`. It adds no scope. Spec note: `specs/pr-1395-settings-ui-shipped-defaults-read-endpoi.md`.

## Steps
1. Review the changed code listed in the spec note (195 runtime file(s), 81 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`settings-ui/phase6-layout`).

## Rollback
Revert the PR. The migration 1007_notification_digest_frequency.sql, 1008_notification_escalation.sql, 1081_site_chain_links.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 1379_dashboard_flow.sql, 202701021408_settings_defaults.sql, 1450_expiry_radar_sources.sql, 1462_dash_pinned_cards_card.sql, 1517_wh_rma_supplier_party.sql, 1626_save_warnings.sql, 666_capacity_plan.sql, 760_expiry_radar_screen.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 946_field_first_options.sql, 948_region_generic_names.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
