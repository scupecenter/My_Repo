# Plan note for PR #1521: feat(registers): row grouping with subtotals on the register grid (XL-7 g2)

Extracted from the diff against `feat/register-groups-g1`. It adds no scope. Spec note: `specs/pr-1521-feat-registers-row-grouping-with-subtota.md`.

## Steps
1. Review the changed code listed in the spec note (417 runtime file(s), 157 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/register-groups-g1`).

## Rollback
Revert the PR. The migration 1000_site_linked_target_state.sql, 1007_notification_digest_frequency.sql, 1008_notification_escalation.sql, 1020_finance_aging_bands.sql, 1065_finance_controls.sql, 1081_site_chain_links.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 1181_company_score_history.sql, 1238_finance_custody_balances.sql, 1365_dash_default_widths.sql, 1366_warranty_default_months.sql, 1368_alert_auto_snag.sql, 1379_dashboard_flow.sql, 1405_idempotency_store.sql, 1406_idempotency_definer.sql, 1411_grid_groups.sql, 1444_calendar_feed_kinds.sql, 1446_label_task_document.sql, 1450_expiry_radar_sources.sql, 1462_dash_pinned_cards_card.sql, 1477_link_conflict_alert.sql, 1478_rule_dry_run.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1503_free_text_to_lists.sql, 1512_new_device_mail_alert.sql, 1517_wh_rma_supplier_party.sql, 1531_derived_dates.sql, 1621_header_aliases.sql, 1625_link_suggest.sql, 1626_save_warnings.sql, 1629_intake_staging.sql, 2771_file_limits.sql, 2772_job_hours.sql, 666_capacity_plan.sql, 760_expiry_radar_screen.sql, 840_regions_in_lists.sql, 882_quality_snag_site.sql, 890_api_tokens.sql, 893_security_settings_role_access.sql, 899_access_transparency.sql, 913_heavy_rate_limits.sql, 946_field_first_options.sql, 948_region_generic_names.sql, 956_register_scan_column.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
