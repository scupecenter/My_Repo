# Plan note for PR #1670: Settings redesign: Screens tab switch rows (rebuild of #1390)

Extracted from the diff against `sr/settings-pages`. It adds no scope. Spec note: `specs/pr-1670-settings-redesign-screens-tab-switch-row.md`.

## Steps
1. Review the changed code listed in the spec note (408 runtime file(s), 163 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`sr/settings-pages`).

## Rollback
Revert the PR. The migration 1000_site_linked_target_state.sql, 1007_notification_digest_frequency.sql, 1008_notification_escalation.sql, 1065_finance_controls.sql, 1074_dash_compare_all.sql, 1075_dash_keyboard.sql, 1076_dash_print.sql, 1077_request_gate.sql, 1093_scope_flags.sql, 1097_notify_pipeline.sql, 1098_import_batch_undo.sql, 1130_contract_boq_register.sql, 1155_dependent_register_links.sql, 1167_level_engine_overview.sql, 1180_company_score_custom.sql, 1181_company_score_history.sql, 1219_dash_tab_activities.sql, 1234_dash_hub_cards.sql, 1238_finance_custody_balances.sql, 1350_warehouse_serials_item_idx.sql, 1360_dash_overview_perf.sql, 1365_dash_default_widths.sql, 1366_warranty_default_months.sql, 1367_warehouse_item_expiry.sql, 1368_alert_auto_snag.sql, 1369_fold_register_triggers.sql, 1405_idempotency_store.sql, 1406_idempotency_definer.sql, 1444_calendar_feed_kinds.sql, 1446_label_task_document.sql, 1450_expiry_radar_sources.sql, 1477_link_conflict_alert.sql, 1478_rule_dry_run.sql, 1503_free_text_to_lists.sql, 1512_new_device_mail_alert.sql, 1531_derived_dates.sql, 1625_link_suggest.sql, 1626_save_warnings.sql, 1629_intake_staging.sql, 666_capacity_plan.sql, 672_budget_cost.sql, 760_expiry_radar_screen.sql, 771_register_link_fills.sql, 775_prefill_from_last.sql, 816_finance_hub_outstanding.sql, 861_weekly_pack.sql, 890_api_tokens.sql, 893_security_settings_role_access.sql, 899_access_transparency.sql, 913_heavy_rate_limits.sql, 948_region_generic_names.sql, 956_register_scan_column.sql, 958_dash_pipeline_merge.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
