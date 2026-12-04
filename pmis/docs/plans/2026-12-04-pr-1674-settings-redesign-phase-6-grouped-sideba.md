# Plan note for PR #1674: Settings redesign phase 6: grouped sidebar, start page, save bar (rebuild of #1394)

Extracted from the diff against `sr/phase5-undo`. It adds no scope. Spec note: `specs/pr-1674-settings-redesign-phase-6-grouped-sideba.md`.

## Steps
1. Review the changed code listed in the spec note (304 runtime file(s), 105 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`sr/phase5-undo`).

## Rollback
Revert the PR. The migration 1074_dash_compare_all.sql, 1075_dash_keyboard.sql, 1076_dash_print.sql, 1077_request_gate.sql, 1093_scope_flags.sql, 1097_notify_pipeline.sql, 1098_import_batch_undo.sql, 1130_contract_boq_register.sql, 1180_company_score_custom.sql, 1181_company_score_history.sql, 1219_dash_tab_activities.sql, 1234_dash_hub_cards.sql, 1350_warehouse_serials_item_idx.sql, 1360_dash_overview_perf.sql, 1365_dash_default_widths.sql, 1366_warranty_default_months.sql, 1367_warehouse_item_expiry.sql, 1368_alert_auto_snag.sql, 1369_fold_register_triggers.sql, 1446_label_task_document.sql, 1477_link_conflict_alert.sql, 1478_rule_dry_run.sql, 672_budget_cost.sql, 771_register_link_fills.sql, 775_prefill_from_last.sql, 816_finance_hub_outstanding.sql, 861_weekly_pack.sql, 890_api_tokens.sql, 893_security_settings_role_access.sql, 899_access_transparency.sql, 956_register_scan_column.sql, 958_dash_pipeline_merge.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
