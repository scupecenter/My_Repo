# Migration reservation registry

One number, one migration, one owner. This file is the claim ledger for
migration numbers from 9600 up; `pmis/tools/checks/check-migration-reservations.mjs`
enforces it in CI (duplicate numbers in the tree, unreserved migrations, and
registry/tree mismatches all fail). Migration numbers may be four, five or
six digits (six-digit numbers are late-bound guards, for example 999945);
the checker and the merge gates read all three widths in migration
directories, registry rows and `db/sql` mirrors, so a six-digit claim
collides, reserves and orphans exactly like a shorter one (2026-12-25,
item 33).

## How to reserve

1. Before writing a migration, allocate its number automatically:
   `node pmis/tools/checks/merge-gates.mjs allocate-migration --live`
   (add `--guard` for a late-bound guard migration in the 99900 range). The
   allocator returns one above the highest number used, reserved or
   contested on `main` and in this tree - never a low gap, because
   migrations apply in lexicographic name order and a gap number would
   replay before the objects it builds on.
2. Add your row to this table **in the same pull request** as the migration.
   The row is the reservation; the first merged row wins the number. The
   merge-gate workflow checks every carrier's claims against live `main`
   and this registry (`merge-gates.mjs collisions-live`) and blocks a
   carrier whose number is already held for a different migration, and
   strict branch protection means the losing claimant must update with
   `main` - and renumber - before it can merge.
3. If your number is contested (table at the end), renumber before merge:
   the pull request that keeps the number is the one named as keeper, every
   other claimant moves to a free number and updates its mirror, spec,
   changelog fragment and contract version together.
4. The prisma migration and its `pmis/db/sql` mirror stay byte-identical
   (enforced by `check-mirrors.sh`), and the contract version in
   `openapi.yaml` matches the migration number.


## Migration order: lexicographic, officially (2026-12-14)

One decision, recorded here and in `pmis/docs/ops/deploy-and-migrations.md`:
**migrations apply in lexicographic (byte, `LC_ALL=C`) name order** — the
order the installer glob, the CI fresh-database gate (`LC_ALL=C sort`), the
API test global-setup (`.sort()`) and the check tools already use. The number
is a reservation, not a dependency order: a five-digit migration (for example
12083) runs before four-digit ones (7226, 9124, 9643, 9795). Therefore every
migration must guard any reference to an object a later-sorting migration
creates: `to_regclass` checks, `record` instead of a later table's row type,
dynamic SQL for later tables, and foreign keys late-bound in a later-sorting
migration (the 12083 keys are bound in 9796). Flipping any one sort to numeric
is forbidden: guards across the tree assume the lexicographic order, and the
final definition of redefined functions depends on it. The CI gate
"Migrations apply on an empty database (lexicographic order, fresh gate)"
applies every migration plus `app_grants.sql` to an empty database on every
run; a migration that only works on an already-built database fails there.
Applied migrations are never renumbered or renamed; collisions among applied
migrations are documented exceptions below, not renames.

## Binding merge orders recorded here

- **#3913 (9643-9646) before #3874 (9649)** — the dictionary tables are the
  single metrics source; 9649 writes tables-first and regenerates its
  setting mirror. Merging 9649 first loses admin edits (architecture
  priority 2, 2026-12-12).
- The canonical `pmo_settings_json()` / `admin_save_pmo_settings()` text
  lives in **9677 (#3916)** and is carried identically in 9612, 9795 and
  9643 so each carrier applies standalone; the check script fails if the
  copies diverge (architecture priority 1, 2026-12-12).

## Reservations

| Number | Migration | Owner |
| --- | --- | --- |
| 9492 | pmo_unification_documents | #2038 (PMO register unification, documents/library register, decision 397 item 27 (item 28 forms/media/knowledge is #1313/12634, decision 433); within the 100; renumbered from 12618: lexical order after its last dependency 9432/9445/9487 and before the 9979 blanket-force, so its functions and grants on projects/project_members apply on a fresh database; below the 9600 registry range, row kept so the number stays claimed in the one ledger) |
| 9610 | ai_stack_force_rls | main |
| 9611 | no_site_caps | main |
| 9612 | pmo_demand_intake_scoring | #3863 |
| 9613 | pmo07_finance | #3872 |
| 9614 | pmo_integration_wiring | #3875 |
| 9616 | erp_template_packs | #3790 |
| 9619 | external_integrations_teams | main |
| 9620 | task_due_reminder | #3885 (keeper) |
| 9623 | notification_matrix_all_channels | #3889 |
| 9624 | prefill_from_last_seed | main |
| 9625 | external_integrations_jira_sync | #3908 |
| 9626 | outbound_test_whatsapp_template | #2819 |
| 9627 | custom_channel_dispatch | #2819 |
| 9628 | benefits_realization | #3864 (keeper) |
| 9629 | pmo_type_settings | #3865 |
| 9630 | pmo_export_settings | #3866 (keeper) |
| 96311 | erp_scheduled_sync | #4272 (renumbered 9631 -> 9632 -> 96311 on 2026-12-25, item 33 migration collisions: 9631 keeper is connect_e2e in #4264 and 9632 keeper is sso_oidc_saml_scim in #4058, one number one owner; 96311 verified free on main, in this registry and in open-carrier search; sorts after 9630 and before 9631_connect_e2e/9632_sso_oidc_saml_scim/9639 in lexicographic order, so the ext-door patches still land after the 957x doors; contract 0.15.96311, mirror db/sql/96311_erp_scheduled_sync.sql byte-identical) |
| 9635 | google_maps_settings | #3900 |
| 9636 | pmo_contract_lifecycle | #3867 |
| 9639 | settings_registry | #3907 |
| 9640 | settings_engine | #3907 |
| 9641 | confirm_prefs | #3907 |
| 9642 | settings_registry_screens | #3907 |
| 9643 | pmo_projects_portfolio | #3913 (keeper) |
| 9644 | pmo_strategy | #3913 (keeper) |
| 9645 | pmo_metrics | #3913 |
| 9646 | pmo_benefits_contractor_alerts | #3913 |
| 9647 | pmo_telecom_metrics | #3913 (merged; #3868 allocation renumbers) |
| 9648 | pmo_wbs_scheduling | #3873 |
| 9649 | pmo_reports | #3874 (after #3913) |
| 9650 | sms_channel_providers | #3888 |
| 9651 | personal_channel_choices | #2819 |
| 9652 | notification_quiet_digest_escalation | #2819 |
| 9653 | settings_registry_keys | #3907 |
| 9654 | settings_registry_remaining_keys | #3907 |
| 9655 | main_constants_registry | main |
| 9656 | code_integrity | main |
| 9657 | settings_registry_main_keys | main |
| 9658 | settings_registry_automation_keys | main |
| 9659 | settings_registry_connect_keys | main |
| 9660 | pmo_settings_registry_keys | #3870 |
| 9661 | ai_write_governance | main (installer_upgrade_rollback #3912 renumbers: first merged claim keeps the number) |
| 9662 | license_activation | #3912 |
| 9663 | setup_wizard | #3912 |
| 9664 | backup_restore | #3912 |
| 9665 | audit_export | #3912 |
| 9666 | support_sla | #3912 |
| 9667 | ui_brand_primer | #3457 |
| 9668 | notification_channel_kinds_after_chat | #2819 |
| 9669 | pmo_allocation | main |
| 9670 | pmo_demand_path | #3916 |
| 9671 | pmo_gate_delivery | #3916 |
| 9672 | pmo_automation_registry | #3916 |
| 9673 | pmo_scheduled_ticks | #3916 |
| 9674 | pmo_governance_routing | #3916 |
| 9675 | pmo_demand_threshold | #3916 |
| 9676 | pmo_approval_areas | #3916 |
| 9677 | pmo_path_settings | #3916 (canonical PMO settings doors) |
| 9678 | pmo_benefit_reviews_due | #3916 |
| 9679 | portfolio_registry_keys_primer_brand | #3870 |
| 9680 | baseline_writer_cutoff | #3914 |
| 9681 | baseline_cost_match_evm | #3914 |
| 9682 | financial_periods | #3914 |
| 9683 | evm_availability | #3914 |
| 9684 | timesheet_actuals | #3914 |
| 9685 | scenario_identity | #3914 |
| 9686 | baseline_settings_counters | #3914 |
| 9687 | pmo_settings_registry_keys | #3825 |
| 9688 | notification_alert_dedupe | main |
| 9690 | pmo_programmes | #3915 |
| 9691 | pmo_project_dependencies | #3915 |
| 9692 | pmo_change_control | #3915 |
| 9693 | pmo_monte_carlo | #3915 |
| 9694 | pmo_portfolio_optimization | #3915 |
| 9695 | pmo_capacity_heatmaps | #3915 |
| 9696 | pmo_ai_planning | #3915 |
| 9697 | pmo_stakeholders | #3915 |
| 9698 | pmo_audit_packages | #3915 |
| 9699 | pmo_roadmap_lessons_benefits_portal | #3915 |
| 9732 | connect_mobile | main |
| 9780 | integration_field_ownership | #3862 |
| 9787 | deliverables_acceptance_document | main |
| 9788 | integration_health_lag | main |
| 9789 | bi_odata_datasets | #4272 union of #3849 (per-dataset OData allowlist of the BI feed; admin lists dataset keys in Settings, empty means every dataset off) |
| 9792 | integration_value_maps_definer_delete | main |
| 9793 | integration_silence_enforcement | #3862 |
| 9794 | pmo_cross_project_risk | #3869 |
| 9795 | pmo_stage_gates | #3871 |
| 9796 | pmo_path_late_binding | #3916 |
| 9880 | register_feed_dispatch | main |
| 9885 | due_date_alerts | main (notif ord 70) |
| 9886 | due_date_escalation | main (notif ord 71/72) |
| 9920 | engine_f_state_time_locks | #4026 |
| 9921 | pmo_wbs_structures | #3873 |
| 9922 | pmo_governance | #3915 |
| 9923 | pmo_evm_control_accounts | #3914 |
| 9924 | pmo_risk_appetite_reserve | #3869 |
| 9925 | negative_benefits | #3864 |
| 9926 | hybrid_delivery | #3326 |
| 9927 | construction_pack | #3867 |
| 9928 | pmo_content_library | #4011 |
| 9929 | benefit_owner_after_closure | #3864 |
| 9930 | search_engine | #4029 |
| 9931 | scoring_engine | #4029 |
| 9932 | contract_engine | #4029 |
| 9933 | label_engine | #4029 |
| 9934 | attachment_engine | #4029 |
| 9935 | license_entitlements_support | #3912 (renumbered from 9927, construction_pack #3867 keeper) |
| 9936 | construction_registers | #3335 (renumbered from 9928, pmo_content_library #4011 keeper) |
| 9937 | ai_ask_settings | #3799 (renumbered from 9929, benefit_owner_after_closure #3864 keeper) |
| 9938 | engine_settings_registry | #4029 |
| 9939 | ask_complete | main |
| 9887 | pmo_demand_registry_isolation | #3863 |
| 9888 | pmo_type_registry_guard | #3865 |
| 9889 | pmo_finance_registry_guard | #3872 |
| 9890 | portfolios_unify_registry_guard | #3488 |
| 9891 | pmo_reports_registry_guard | #3874 |
| 9892 | pmo_benefits_registry_guard | #3864 |
| 9893 | task_due_registry_guard | #3885 |
| 9894 | schedule_sync_registry_guard | #3886 |
| 9895 | calendar_sync_registry_guard | #3884 |
| 9896 | channel_chat_registry_guard | #3883 |
| 9986 | external_integrations_slack | #3883 (keeper of 9986; ai_cost_ledger in #4059 renumbered to 99987 on 2026-12-19) |
| 9897 | team_chat_registry_guard | #3882 |
| 9898 | notification_matrix_registry_guard | #3889 |
| 9899 | pmo_allocation_registry_guard | #3868 |
| 9900 | pmo_stage_gates_registry_guard | #3871 |
| 9901 | inbound_retry_policy | #3896 |
| 9940 | data_quality_registry_guard | main |
| 9941 | ai_config_union | main |
| 9942 | data_quality_trends_registry | main |
| 9943 | report_calendar_registry_guard | main |
| 9945 | ai_write_config_keep | main |
| 9946 | ai_qc_governed_write | main |
| 9947 | ai_ops_automation_draft | main |
| 9948 | milestone_weight_suggestion_registry_guard | #4018 (declares workflow.milestone_weight_suggestion from 10570) |
| 9949 | offline_conflict_inbox | main |
| 10030 | milestone_weight | #3931 (before #4018, migration 10570) |
| 10210 | data_quality_dq8 | main |
| 10260 | report_folders_tags | main |
| 10261 | report_templates | main |
| 10280 | report_designer_settings_panel | #3940 |
| 10281 | report_instant_alerts | #3942 (after #3989, the one report_alert_hits definition) |
| 10300 | pmo_pack_versions | #3939 |
| 10301 | report_settings_insights | #3941 |
| 10320 | report_alert_conditions | #3927 (after #3989) |
| 10321 | report_source_governance | main |
| 10521 | data_quality_trends | main |
| 10522 | data_quality_anomaly | main |
| 10570 | milestone_weight_suggestion | #4018 (after #3931, migration 10030) |
| 10602 | committee_policy_project_links | #3980 (over #4050 steering committee 12340; decision_ref reader, sorts before 12340) |
| 10800 | password_reset_min_timing | main |
| 10860 | client_setup | #4024 (before #4025) |
| 10870 | client_setup_onboarding | #4025 (after #4024, same Client Setup tab) |
| 10930 | governance_automations | #3471 |
| 10947 | portfolio_insight_pack | main |
| 10948 | site_esg_asset_pack | main |
| 10970 | label_drafts_score_schema | main |
| 11614 | dashboard_portfolio_exceptions | main |
| 11620 | pmo_gate_assurance | main |
| 11621 | pmo_workforce_planning | main |
| 11711 | report_governance | main |
| 11712 | report_calendar_subscriptions | main |
| 11720 | pmo_governance_wiring | #3916 |
| 11986 | ask_additions | main |
| 11987 | api_perf_measurement | main |
| 12041 | ai48_foundation_persisted | main |
| 12075 | plc_surfaces15_persisted | #3916 |
| 12076 | ai48_plc_external9_persisted | main |
| 12080 | plc_foundation28_persisted | #3916 |
| 12081 | plc32_persisted | #3916 |
| 12082 | plc_creation22_persisted | #3916 |
| 12083 | plc_initiation_steering | #3916 |
| 12085 | plc_activation_relations_rollup | #3916 |
| 12222 | initiation_resource_persisted | main |

## Resolved collisions (2026-12-12)

- Migration **9620**: claimed by #3885 (task due reminder, created first,
  keeper) and #3888 (SMS channel). #3888 renumbered first to 9628, then to
  **9650** when 9628 was found reserved for benefits (#3864, keeper).
- Migration **9630**: claimed by #3866 (PMO export, keeper) and #2819
  (personal channel choices). #2819 renumbered to **9651**.
- Migration **9643/9644**: claimed by #3913 (PMO foundation, keeper) and
  #3907 (settings registry keys). #3907 renumbered to **9653/9654**.
- Migration **9647**: claimed by #3868 (PMO allocation, keeper) and #2819
  (quiet/digest/escalation). #2819 renumbered to **9652**.
- `report_alert_hits` has exactly one definition, in 0900 (#3989);
  #3942 (10281) and #3927 (10320) only insert into it and merge after #3989.
- Client Setup is one tab: #4024 (10860, branding + trial) merges before
  #4025 (10870, import + checklist); the merged tab carries all four
  sections and every key stays under `client.*`.
- Notification catalogue **ord 71/72**: already taken on main by
  `due_date_overdue` / `due_date_escalation` (9885). #3885's `task_due` /
  `task_overdue` join at **ord 73/74** instead.

## Contested numbers in open pull requests

A contested number has more than one claimant among open pull requests;
only the keeper may merge with it, the rest renumber first (rule 3 above).
Every number claimed by the architecture/settings/engine partition and the
PMO carriers was inventoried live on 2026-12-12 and is reserved in the
table above with no collision left inside that set. Numbers claimed only
by pull requests outside that set are not recorded here yet rather than
recording a partial inventory as complete; the CI check still prevents
any such collision from merging, because a migration whose number is
reserved above for a different name, or that has no reservation row, fails.

| 12084 | perf57_measure_persisted | main |

## Registered 2026-12-14 (isolated-test repair 4)

Every migration numbered 9600 or higher found in the union of main and the
open carriers on 2026-12-14 that had no row above is registered here, with
the renumbering of unapplied claimants to free numbers done in their own
carriers the same day (mirror included). Applied-on-main collisions are
not renumbered: 8040 (chain_rules_seed + worker_registry_complete, below
the reserved range), 9669 and 9943 (duplicate numbers already applied on
main; applied migration names are never edited or renamed, so the
duplicates stay as shipped). The check script carries those as named
historical exceptions so the gate can run on any tree.

| 9701 | report_ai_registry | #3962 |
| 9702 | report_custom_registry | #3962/#4015 (renumbered from 9689, settings_registry_ai_reader keeper) |
| 9734 | ai_ask_memory | #3810/#3811 |
| 9735 | ai_semantic_index | #3811 |
| 9736 | voice_config_registry | #1926 |
| 9950 | ai_eval_reset_grants | #3799/#3800 |
| 9951 | settings_registry_ai_reader | #3799/#3800 |
| 9952 | pmo_baseline_registry_guard | #3914 |
| 9953 | engines_registry_guard | #2145 (renumbered from 9944, report_governance_registry_guard keeper) |
| 9954 | pmi_communications_registry_guard | #3889 (renumbered from 9944) |
| 9955 | pmo_predictive_registry | #3869 (renumbered from 9944) |
| 9956 | quality_capa_ui_features_guard | #3719 (renumbered from 9951, settings_registry_ai_reader keeper) |
| 9957 | attendance_field_link | #3030 |
| 9958 | pmo_value_control_registry_guard | #3915 (renumbered from 9948 on 2026-12-15) |
| 9959 | settings_registry_pmo_exports | #3866 (renumbered from 9957, attendance_field_link keeper) |
| 9960 | installer_upgrade_rollback | #3912 |
| 9961 | license_activation | #3912 |
| 9962 | setup_wizard | #3912 |
| 9963 | backup_restore | #3912 |
| 9964 | audit_export | #3912 |
| 9965 | support_sla | #3912 |
| 9966 | license_entitlements_support | #3912 |
| 9967 | signed_update_trust | #3912 |
| 9968 | signed_license_protection | #3912 |
| 9969 | client_setup_registry_guard | #4024 (renumbered from 9960, installer_upgrade_rollback keeper) |
| 9976 | client_setup_excel_registry_guard | #4025 (renumbered from 9970, ai_visual_late_binding keeper in #3811; registry declarations for the 10870/10910 keys, client_setup_overdue job seed and data-reset classification; 10870/10910 replay before 9639/1097 in lexical order) |
| 10810 | report_designs | #3962/#4015 |
| 10900 | engine_unification_g | #2145 |
| 10910 | excel_security_settings | #4025 |
| 10920 | excel_download_rate_limit | #4025 |
| 10946 | launch_scenario_pack | #3873 |
| 10960 | import_column_mapping_learning | #2145 |
| 10961 | import_column_mappings_data_reset | #2145 |
| 10962 | settings_registry_engines_keys | #2145 |
| 10980 | report_from_saved_view | #3962/#4015 |
| 11010 | report_catalogue_admin | #3962/#4015 |
| 11615 | pmo_value_control | #3915 |
| 11619 | report_board_pack | #3962/#4015 |
| 11624 | pmo_business_case_pir | #3864 |
| 11710 | report_advanced | #3962/#4015 |
| 11721 | pmo_predictive_control_tower | #3869 |
| 11722 | telecom_compute_board_pack | #2145 |
| 11723 | report_custom | #3962/#4015 (renumbered from 11720 in #4015, pmo_governance_wiring keeper) |
| 11724 | report_conversation | #3962 |
| 11730 | notification_intelligence | #3889 |
| 11990 | quality_ncr_capa | #3719 |
| 12042 | ai48_automation_persisted | #4026 |
| 12043 | ai48_domain_persisted | removed from #3915: duplicate ai48 core, sole owner is 12081 in #3916 (also seeds ai48.domain) |
| 12044 | ai48_report_qal_persisted | #3800 (renamed from ai48_report-qal_persisted: registry names are [a-z0-9_]) |
| 12045 | ai48_connect_persisted | #3889 |
| 12047 | ai48_ask29_persisted | #2014 |
| 12048 | ai48_report22_persisted | #4015 |
| 12060 | ai_governance52_persisted | #3799/#3800 |
| 12071 | ai_qal22_persisted | #3800 |
| 12072 | ai48_search14_persisted | #3799/#3800 |
| 12073 | wbs21_persisted | #3873 |
| 12074 | ai48_plcask11_persisted | #3799/#3800 (keeper) |
| 12077 | pmo14_persisted | #3915 |
| 12078 | plc_governance_tolerance_persisted | #3914 |
| 12079 | pmo14_persisted | #3864 |
| 12086 | notification_intelligence_conflict | #3889 |
| 12087 | ai_draft_sessions | #3873 (renumbered from 12074, ai48_plcask11_persisted keeper) |
| 12089 | engines_hub_persisted | #1941 (renumbered from 12085, plc_activation_relations_rollup keeper) |
| 12111 | pmi_reporting | #4015 |
| 12112 | pmi_communications | #3889 |
| 12113 | pmi_uncertainty | #3914 |
| 12114 | ask_initiation_assistant | #3799/#3800 |
| 12221 | initiation_risk_persisted | #3869 |
| 12223 | initiation_quality_persisted | #3719 |
| 12224 | initiation_communications_persisted | #3889 |
| 12225 | notification_transport_settings | #3889 |
| 12226 | pmo_competing_decision_rights | #3916 |
| 12230 | system_footer | #4024 |
| 9971 | automation_flow_fire_alias | #4047 (repair record-kind fire: register_definitions alias shadowed the record variable d) |
| 9972 | pmo_termination_release | #4026 |
| 9977 | pmo_regprocedure_forward_fix | #805 (renumbered 2026-12-16 from 12233, site_sign_logistics keeper in #2506 with 12234 in #3811 and 12235 in #4026 after it; 9977 also sorts after 9670/9671/9674/9676 in lexicographic order so the forward fix is final on a fresh database) |
| 9978 | rollout_contract_regprocedure_forward_fix | #805 (forward fix for the remaining to_regproc signature probes in historical 9799 and 9636; sorts after both in lexicographic order) |
| 12231 | ai48_mobile_persisted | #2610 (renumbered from 12046 above main 12226; 12227 contract of 9799 and 12230 in #4024 skipped) |
| 12232 | perf_ui_persisted | #2610 (renumbered from 12088) |
| 12236 | ai48_settings_rollback_guard | #4015 (repair: final server-derived ai48 settings save/rollback, sorting after the later ai48 core carriers 12060-12231 that redefine the doors; renumbered 2026-12-16 from 12233, site_sign_logistics keeper in #2506; 12234 ai_visual_inspection on main and 12235 ai48_tick_lock_wait in #4026 skipped) |
| 12234 | ai_visual_inspection | #3811 (renumbered from 12232 on restack onto main a63efae46754; 12232 keeper is perf_ui_persisted in #2610 on main, 12231 keeper is ai48_mobile_persisted; originally renumbered from 12226) |
| 9970 | ai_visual_late_binding | #3811 (late binding for 12234: ai_calls FK, feature check, registry rows, union shared functions) |
| 9973 | pmo_no_self_approval_late_binding | #3811 (repair 12226 section 03: lexicographic order let 9674 overwrite the no-self-approval route, 9643 drop the viewer level, and the backstop triggers were never created) |
| 12235 | ai48_tick_lock_wait | #4026 (renumbered 2026-12-16 from 12233, site_sign_logistics keeper in #2506; earlier renumbered from 12231 after #2610 took 12231/12232 on main; earlier renumbered from 12226, pmo_competing_decision_rights keeper) |
| 12308 | gis_network_layer | #3900 |
| 9799 | rollout_one_plan | #3916 |
| 9975 | pmo_benefits_rollup_portfolio_scope | #4015 (benefits rollup scoped to its portfolio/goal; acceptance item 9; renumbered from 12239 so it sorts after 9699 in lexicographic order) |
| 12309 | system_identifier_footer | #4025 |
| 9730 | product_name_default | #4025 (lexical order after 8623: ui.product_name display-name default, custom admin values kept) |
| 9731 | ui_brand_sapphire | #4025 (lexical order after 8857/9667/9679: visible UI design list with sapphire, stored values moved) |
| 9979 | force_row_level_security | #3380 (renumbered from 9101: the blanket FORCE loop must sort after every current migration in lexicographic order, otherwise tables created or enabled by later migrations stay unforced) |
| 99966 | m365_files_sharepoint_onedrive | #4053 (renumbered from 9984 (9984 contested by #3804/#3345; earlier from 9983: pmo_pack_versions_registry_guard on main; late lexicographic order kept: after 9997, before 9998 definer doors)) Renumbered from 99985 on 2026-12-23: 99985 keeper is security_completion in #4375 (collision among open carriers); 99977 verified free on main and among carriers active since 2026-12-22. Renumbered from 99977 to 99966 on 2026-12-23. |
| 99988 | external_integrations_zoom | #4052 (renumbered from 9987 on 2026-12-21: 9987 keeper is pmo_cycle_registry_guard in merged #1399; 99988 sorts after 9986 slack and 99986 teams, no dependency on teams tables, before the 9998 definer patch in lexicographic order) |
| 99959 | external_integrations_slack | #1812 (Slack as an external integration kind, off by default, activation only from Settings) Renumbered from 99985 on 2026-12-23: 99985 keeper is security_completion in #4375 (collision among open carriers); 99971 verified free on main and among carriers active since 2026-12-22. Renumbered from 99971 to 99959 on 2026-12-23. Renumbered from 99965 to 99959 on 2026-12-24 per review sequence: 99965 collides with 99965_absence_create_perf in open #4267; 99959 verified free on main 5bc547f, in this registry, and among active carriers checked; distinct from 99958 (#4380) and 99966 (#4302); same lexicographic window after 4296/9310/9639 and before the 9997/9998 sweeps. |
| 99986 | teams_graph_complete | #4055 (renumbered from 9985 on 2026-12-19: 9985 keeper is connect_mobile_activation in #4066; 99986 verified free on main and reserved here before the renumber; sorts after 9619 teams kind) |
| 99992 | fk_leading_indexes | #4060 (SKILLS-FIX-20261218-07/08: 42 FK leading indexes + 3 schema-declared columns no migration created; renumbered from 9981 on 2026-12-20, keeper is ai_key_clear_test_audit in #4057, and 9993 is contested by the calendar carriers #3884/#3847; 99991 sorts after 99989/99990 and before the 9999 catalogue-only migration, so every referenced table and column already exists) |
| 99901 | test2_transport_activation_pmo14 | #4060 (TEST2-20261218-28/29/31; renumbered from 9982 on union with main, 9982 is ui_brand_carbon keeper; renumbered from 9990 on restack onto main c0e8d6f56c8b, 9990 is site_health_weights_registry_guard in merged #2476; 99901 sorts before the 9997 policy sweep and 9998 definer patch, so both stay final) |
| 9991 | integration_framework | #4054 (renumbered from 9981; keeper is ai_key_clear_test_audit in #4057) |
| 9996 | inbound_webhook_api_keys | #4054 (DIRECT-ACT-43: inbound source linked to framework connection, allowed events, body/replay limits, scoped keys) |
| 99989 | google_meet | #4054 (PLAN14-11: Google Meet real conference creation on the Connect framework, admin activation only) |
| 10600 | role_responsibilities_one_click_grant | #3926 |
| 10101 | report_drill_layouts | #3990 (restack onto main 32c390aa7ed8 after #3669; number free on main, row added in carrier so migration 10101 is reserved in the one ledger) |
| 12310 | permission_comment_recommend_actions | #3926 (positions catalogue, decision 362) |
| 12311 | positions_catalogue | #3926 (positions catalogue, decision 362) |
| 9974 | one_click_grant_registry_guard | #3926 (lexical order after the settings registry 9639: declares access_request.one_click_grant on a fresh install) |
| 9982 | ui_brand_carbon | #3879 (Carbon foundation/profile; stored primer values move to carbon; lexical order after 9731/9980) |
| 9983 | pmo_pack_versions_registry_guard | #3939 (registry declarations for the five 10300 pack settings keys and data-reset classification of pmo_pack_versions; 10300 replays before 9639 in lexical order) |
| 9988 | report_designer_registry_guard | #3940 (registry declaration for reports.designer seeded by 10280; 10280 replays before 9639 in lexical order) |
| 9989 | report_settings_registry_guard | #3941 (registry declarations for the thirteen reports.* keys seeded by 10301; 10301 replays before 9639 in lexical order) |
| 9987 | pmo_cycle_registry_guard | #1399 (registry declarations for pmo.requests/pmo_cycle.settings seeded by 12526/12527; no second money ledger, custody money stays in the Financial Hub ledger #987 and vehicles in Car Dispatcher #3039; 1xxxx replays before 9639 in lexical order) |
| 12526 | pmo_requests | #1399 (unified PMO requests register) |
| 12527 | pmo_plan_cycle | #1399 (plan approval generates unified requests; specialist act closes, plan reflects, assignment letter in-system) |
| 9733 | ai_doc_pdf_feature | #3804 (doc_pdf switch; late binding 9984 re-applies the union after 9735/9937/9970) |
| 9984 | ai_doc_pdf_late_binding | #3804 (lexicographic order: 9733 replays before the later ai_cfg/admin_set_ai_config/ai_call_begin definers, so the doc_pdf union is final here) |
| 9980 | ui_brand_constraint_cleanup | #3879 (old design value out of the live ui_brand list; predecessor 9731 merged on main, no open-PR dependency — Strix 2026-12-18) |
| 9985 | connect_mobile_activation | #4066 (google-services.json + iOS signing sealed in system settings; lexical order after 9732) |
| 9487 | definer_doors | #3669 (door rule on link_triggers_run and alert_rule_notify, grant-gate reason in email_in_receive; below the 9600 registry range, row kept so the number stays claimed in the one ledger) |
| 9491 | pmo_unification_field_registers | #1577 (PMO register unification, Master decision 397, field registers and forms register; renumbered from 12620 on 2026-12-19 because lexicographic order replayed 12620 before 1496_field_forms and the guard silently skipped the linkage columns on a fresh database; 9491 sorts after 1496/9432/9487/9490, before 9496/9506; below the 9600 registry range, row kept so the number stays claimed in the one ledger) |
| 9998 | definer_doors_strix | #3669 (Strix 2026-12-18: door rule on the 217 unguarded writing SECURITY DEFINER functions; 9998 sorts after every migration open at triage time except 9999_site_health_card, which defines no function, so the in-place body patch is final in lexicographic order) |
| 9632 | sso_oidc_saml_scim | #4058 |
| 9633 | sso_identity_completion | #4058 (the seven unique items of #853/#3600 transferred into the one SSO stack) |
| 9634 | sso_identity_gaps | #4058 (the ten gaps of the deleted #853/#3600 slices over the 9633 schema: full Identity editing, per-IdP test connection and single logout, state-bound ACS, Arabic label/order/certificate fingerprint and expiry/first-last-name attributes, domain/JIT semantics, notifications and guards, consent screen, already-linked consent refused; sorts after 9633 and before the 9997/9998 sweeps) |
| 999841 | marketplace_release_compatible_reasons | #3345 (renumbered 2026-12-27 at union with main 6ee71fd69f71, 99984_loop_activation_guard on main is keeper; earlier renumbered from 9984/9941; sorts after 9401/9402 so marketplace_releases exists, before 9998 definer doors) |
| 12423 | marketplace_packages | #3345 (install from file; setting marketplace.packages, no table) |
| 7225 | external_suspended | #3345 (renumbered from 7221, photo_stamp on main is keeper; sorts after 7224, before 7226) |
| 99902 | external_suspended_registry_guard | #3345 (renumbered 2026-12-27 at union with main 6ee71fd69f71, 9990_site_health_weights_registry_guard on main is keeper; registry declaration for integrations.external_suspended seeded by 7225; 7225 replays before 9639 in lexical order; sorts after 9639, defines no function, so the 9997 policy sweep and 9998 definer patch stay final) |
| 999762 | updater_marketplace_remote | #3345 (packages 34/41: updater.feed registry declaration, OFF by default; sorts after 9639 settings registry and 97031 updater door) |
| 999506 | updater_audit_completion | #3345 (audit: updater delivery log/DLQ on the one automation_event_outbox, full updater.feed setting delete, FORCE RLS; sorts after 99902 and before 9995/9997/9998 sweeps so the policy and definer-door sweeps stay final) |

| 9997 | rls_policy_roles | #4065 (Strix 2026-12-18: no RLS policy applies to PUBLIC; 9997 sorts after every migration open at triage time except 9998 definer doors and 9999 catalogue-only, neither of which creates a policy, so the ALTER POLICY sweep is final in lexicographic order and app_grants.sql re-runs it at every deploy) |
| 12312 | assignment_project_scope | #1257 |
| 9981 | assignment_project_scope_late_binding | #1257 (renumbered from 9997 on 2026-12-20 because main #4065 claimed 9997 for rls_policy_roles and the duplicate-number gate refuses two 9997s; 9981 was free and sorts after 2640/7226 and before 9982; lexicographic order: 12312 replays before 2640 creates projects/sites.project_id, so its project FKs, grants and notification backfill bind here on a fresh install) |
| 9910 | site_hub_registry_guard | #1156 (registry declaration for the site_hub section of ui.features seeded by 0997, which replays before 9639 in lexical order; description and consumers only, value untouched; number verified free in main, this carrier and this registry 2026-12-19) |
| 9911 | site_hub_excel_seed_retirement | #1156 (Master decision 450, item 9663, Site Hub slice 4: later migration preserving values, identifiers, attachments and history; non-matching columns queued in site_hub_structure_review without deletion or regeneration; Excel seed ownership and orphan Excel assignments retired, Excel range fallback deleted from site-master-sections.ts; number verified free in main 318edd32, this carrier and this registry 2026-12-20) |
| 9995 | deviation_alerts | #3990 (DIRECT-ACT-49: explicit project scope, exception-report link, central notification-matrix type, test record and audited delete on alert_rules; no parallel engine) |
| 10102 | report_external_sources | #3990 (DIRECT-ACT-47: external https data sources for Report Center dashboards; screen settings, sealed secret, connection test, activate/deactivate/delete, scope-checked live read; no parallel engine) |
| 99975 | report_export_pdf_activation | #3990 (DIRECT-ACT-48: PDF engine activation in the pmo_exports setting — enabled, admin-entered Chromium path, sandbox switch, test and clear from Settings > PMO export; pdf_engine_cfg() is the no-session central reader for the PMO export, the weekly pack and the health check; no server environment; sorts after 9630/9959 and before 9998) |
| 12340 | steering_committee | #4050 |
| 99952 | sso_registry_reset_guard | #4058 (registry declaration for invitations.allowed_domains seeded by 9632 before 9639, sso_identity_lookup definer grant, data-reset decisions for the SSO tables; renumbered from 99976, then 99978, then 99971 on 2026-12-24 because 99971 is integration_value_maps_read in #4272 which precedes #4058 in the merge sequence; 99952 verified free on main, in this registry and in open-PR search, sorts after 9639 and before the 9998 definer patch) |
| 99991 | steering_connect_bridge_guard | #4050 (Connect-bridge FK/triggers for 12340; 12340 replays before 2120_meetings in lexicographic order so connect_meetings does not exist yet; guard also declares steering.committee in the settings registry, registers the steering_committee job and grants the reset role on the steering tables; it defines no function or table and no policy applies to PUBLIC, so the 9997 policy sweep and 9998 definer patch stay final) |
| 99993 | committee_policy_links_guard | #3980 (late binding for 10602: project_register_links projects FK and settings-registry declarations for committee.policy_links and projects.register_links; 10602 replays before 9643 projects and 9639 settings registry in lexicographic order; defines no function or table and no policy applies to PUBLIC, so the 9997 policy sweep and 9998 definer patch stay final) |
| 99994 | integration_circuit_deadletter | #4068 (architecture audit item 45: circuit breaker per integration with threshold/open/half-open settings, automated dead-letter requeue with audit + alert on the event bus, ERP and outbound queues, visible OAuth refresh-token expiry; sorts after 9991/9576/4298 so every table it touches exists) |
| 999991 | erp_circuit_job_allowlist | #4272 (late-binding delta over main 99994: admits signed erp_sync and external_monitor jobs at integration_circuit_allow/record; sorts after 99994/99998, before 99999 in lexicographic order; replaces the carrier's duplicate 99969 copy of 99994, removed 2026-12-24) |
| 999686 | public_share_links | item 179 / decision 601, #4455 (public share links on the one dashboard_share_links engine: target_kind dashboard/report/report_pack/board_pack, stored scrubbed snapshot, hash-only 256-bit token, mandatory expiry, passcode/max_views/rate limit, FORCE RLS, kill switch, revoke triggers + hourly tick, audit + Outbox; public off by default, allowed_targets dashboard only, allow_contacts/allow_prices off; renumbered from 99967 on 2026-12-25 (wave1): 99967 is upload_ai_streaming_limits_guard in open #4080 (one number one owner, all-open-carriers scan); 999686 verified free on main e38d30f1e0a3, in this registry and in open-PR search (999681 #4412, 999682 #4414, 999683 #4417, 999685 #4456); sorts after 999685 and before 999691, the 9997 policy sweep and the 9998 definer patch in lexicographic order; mirror db/sql/999686_public_share_links.sql byte-identical) |
| 99979 | connector_activation_framework | points 11-16 (2026-12-22): unified activation templates, Smoke Test Gate, connector health, webhook subscription register/renewal, expiry alerts, Teams scope proof + Graph subscriptions, Zoom deauthorization, Google Meet OAuth connect + import/sync, Connect admin policies; sorts after 99994 so intfw_connections, ext settings, zoom/meet tables and integration_resilience_alert exist |
| 99995 | state_kind_column | #3923 (renumbered from 10021 on rebase: 1382 already added list_values.kind with a seven-kind CHECK; this late migration widens it to the closed eight incl. lock) |
| 99996 | state_kind_colours | #3923 (renumbered from 10022 on rebase; sorts after the 9639 settings registry so the state_kinds.colours declaration lands in the same carrier) |

| 10285 | pmo_dashboard_templates | #3977 (PMO dashboard templates) |
| 10286 | pmo_cross_filter_defaults | #3977 (cross-filter and defaults per role) |
| 12413 | pmo_hub_dashboard | #3977 (one PMO dashboard, one tab per hub, live readings) |
| 9992 | pmo_dashboards_registry_guard | #3977 (registry declarations for the four pmo dashboard settings keys seeded by 10285/10286/12413 and data-reset KEEP classification of pmo_dashboards/pmo_user_prefs, moved out of 12413; 1xxxx replays before 9639 in lexical order; 9984 taken by #4053, 9985 by #4066; renumbered from 9986, ai_cost_ledger in #4059 is the keeper) |
| 9999 | site_health_card | #1818 (dashboard site health card joins the settings catalogue; catalogue only, defines no function, so it sorts after 9998_definer_doors_strix without disturbing its final body patch) |
| 12414 | site_hub_list_identifiers | #1156 (Site Hub slice 1, decision 450: standard/additional lists defined in Settings > Registers alone, bound by register/field/stage/package identifiers in the site_hub section of ui.features; validator patched in place, no table) |
| 12415 | site_hub_automation_generation | #1156 (Site Hub slice 3, Master decision 450, item 9662: automation generation guard over existing engines only; no generation before activation + site/wave joined to plan + gate, no closed/cancelled package, no moved site without approval, list open/rename/reorder emits no event; renumbered from 12414, kept by slice 1 site_hub_list_identifiers; 12415 verified free in carrier head e9b10e8f registry and main 16a3ed7f code search 2026-12-20, 12424 reserved for #4067 untouched) |
| 0884 | site_health_score | #2476 (site health score detail and weights, the second reading beside the 9999 list colour; mirrors 0884 and 884 byte-identical; catalogue block removed, 9999 owns the card) |
| 9990 | site_health_weights_registry_guard | #2476 (registry declaration for dashboard.site_health_weights seeded by 0884; 0884 replays before the settings registry 9639 in lexical order; renumbered 2026-12-20 from 9997, rls_policy_roles in #4065 merged on main 16a3ed7f is the keeper; 9991/9996 taken by #4054, 9993 by calendar #3847/#3884, 9994 planned for maps #3453, 9995 by #3990; 9990 sorts after 9639 and defines no function, policy or table, so the 9997 policy sweep and 9998 definer patch stay final) |
| 12623 | pmo_unification_committees_decisions | #4085 (PMO unification wave 5a, committees and decisions behind steering_*; renumbered 2026-12-22 from 12612 on the union with main ba18168f5c26 because 12612 is client_branding_font_theme on main) |
| 99970 | steering_unification_registry_guard | #4270 (renumbered from 99997 on the union with main 823613693785 because 99997 is ai_governance_default_on on main; 99970 verified free on main and in this registry, sorts after 9639/12623 and before 99991; late binding for 12623: steering.unification settings-registry declaration and steering_origin_links data-reset grant/policy; 12623 replays before 9639 settings registry in lexicographic order; defines no function or table and no policy applies to PUBLIC, so the 9997 policy sweep and 9998 definer patch stay final) Renumbered from 99990 on 2026-12-23: 99990 keeper is google_meet_search_path in #4057 (collision among open carriers); 99970 verified free on main and among carriers active since 2026-12-22. |
| 12611 | pmo_unification_issues | #3031 (PMO register unification, Master decision 397, issues register) |
| 12644 | notifications_mobile_retention | #4066 (ARCH46-44 notifications retention tick, mobile channel) |
| 9490 | pmo_unification_attendance | #2499 (PMO register unification, decision 397 item 23; renumbered from 12638 so it sorts lexicographically after its dependencies 1452/9416/9432 on a fresh database, and from 12632 before that, keeper contractor-evaluation #2191) |
| 12610 | pmo_unification_risks_change | #3032 (PMO register unification decision 397, items 13+15 risks and change control) |
| 12313 | daily_plan_photo_read_doors | #4065 (Strix: Daily Plan photo read doors doc_dp_photo_owner/doc_dp_photo_row_ids owned by sham_definer; renumbered from 12311 on the TEST2 item 10 restack because 12311 is positions_catalogue on main) |
| 12315 | identity_rls | #4065 (TEST2-20261218-55: the ten identity/assignment tables enable and force RLS with named-role policies; renumbered 2026-12-19 from 12312, trust_core keeper in #1536, after 12313 daily_plan_photo_read_doors here and 12314 esign_envelope_lifecycle in #3901; still sorts before the 8853 role rename whose OID-preserving rename carries the policies to the sham_* spellings) |
| 12416 | site_hub_project_pin | #1156 (Site Hub storage door: the Site Hub definition pinned into a PLC project copy at approval is stored server-side from the live ui.features site_hub names with its version and fingerprint in plc_project_site_hub_pins; rows fill site_hub_pin in the project perspective, publishing a newer definition never rewrites a pinned project; 12414 is slice 1, 12415 is slice 3, 12424 is #4067) |
| 9994 | site_hub_automation_late_binding | #1156 (Site Hub slice 3, decision 450, item 9662: late binding for 12415, renumbered from 9995 on the union with main 2d88e29cdd28 because 9995 is deviation_alerts in #3990 on main; which replays in lexicographic order before 9643 projects, 9799 rollout_plans and register_records exist and before 4297 defines automation_settings_changed_trg; installs the guarded generation/line/identity/source-event triggers, the definer grant and the narrowed settings trigger function once the tables exist; guarded and idempotent, no new table, role or default) |
| 12622 | identity_rls_real | #4079 (ARCH46-22: fail-closed party-scoped read policies on the eleven identity/delegation tables, replacing the nominal USING (true) SELECT policy from 12315; group_members.ends_on ensured idempotently because 4731 sorts after 12622 in lexicographic order) |
| 4298 | automation_event_bus_order | #4068 (architecture audit item 17: ordered event bus over the 4297 outbox — seq + subject_key head-of-line drain, dead-letter visibility/replay, seeded-OFF hourly automation_event_bus tick; sorts after 4297, number free on main and in this registry 2026-12-21) |
| 999501 | erp_item_mirror | #4272 union of #3336 (ERP item-master mirror, off by default; admin enters base URL and secret in Settings > External integrations and enables it; renumbered from 12316 because 12316 replays before 5067/9569 in lexicographic order and its data-reset anchors and ext_integration_settings rowtype do not exist yet) Renumbered from 99983 to 99970 on 2026-12-23. Renumbered 99950->999501 on 2026-12-24: 99950 keeper is project_board_steering in #4404 (claimed first, one number one owner); 999501 verified free on main, in this registry, in open-PR search and among active carriers, sorts immediately after 99950 and before the 9997 policy sweep and the 9998 definer patch; its sync_event_outbound restatement carries the 96311 ext_sync_tick guard so the scheduled tick keeps its push door, and its sync_event_mark restatement carries the 9633 definition plus the same guard (9633 sorts after 96311 and would otherwise wipe the tick mark door). |
| 99971 | integration_value_maps_read | #4272 union of #3784 (ERP linkage Mapping reads; renumbered from 12318 because it patches 9573/9433 doors that replay after 12318 in lexicographic order; 99987 is ai_cost_ledger on main) Renumbered from 99982 to 99971 on 2026-12-23. |
| 9902 | integration_outbox_reliability | #3784 (plan 14 / decision 430: dedupe_key, attempts, last_error, dead-letter and audited requeue for the 9572 outbox; sorts after 9572-9581/9780 and before the 9998 definer-door patch; renumbered from 9995 (deviation_alerts in #3990 on main) via 9986 (external_integrations_slack keeper) to 9902 on the union with main d10611b8f3) |
| 99981 | durable_job_queue | #4282 (durable job engine carrier (PostgreSQL SKIP LOCKED queue: transactional idempotent enqueue, lease/heartbeat/fencing, restart recovery, backoff retry, dead letter; renumbered from 99995 on 2026-12-23 because main took 99995/99996 for state_kind; sorts after 99901 and before the 9998 definer patch) |
| 99982 | durable_job_circuit_settings | #4282 (circuit breaker per queue/kind, full jobs.durable settings in the registry, admin monitor for the 99981 durable job engine; renumbered from 99996 on 2026-12-23; sorts after 99981 and before the 9998 definer patch) |
| 99984 | loop_activation_guard | #4283 (safe activation for the four fail-closed loops sales_readiness/ext_sync/jira_sync/approval_escalation: prerequisites, recorded activation test, step-up, audit, safe refusal, generic panel cannot switch them on; sorts after 9920/9968 and before the 9998 definer patch; renumbered from 99995 then 99990 on 2026-12-23 because 99995 is state_kind_column on main and 99990 is calendar_sync_google_outlook in #4319; 99984 verified free on main 857ece01d963) |
| 99977 | automation_flows_entry_holders_cross_register | this carrier (the three proven #4127 differences inside automation_flows: entry_holders audience, cross-register rules + version_created + armed_at, four OFF starters, record Automations tab; 99977 verified free on main 50d1afd7f9a6, sorts after 4297/4298/9672/9971 and before the 9997 RLS sweep and 9998 definer patch in lexicographic order) |
| 12612 | client_branding_font_theme | white-label completion: client font_family + default_theme inside client.branding (extends 10860; replays after 10860_client_setup, before the 99xx sweeps) |
| 999802 | jira_erp_registry_guard | #3908/#3334 union in #4303 (registry declarations for the jira/erp system-values keys added by 7230, which replays before the settings registry 9639; defines no function, table or policy; renumbered from 99995 on 2026-12-23, 99995 is state_kind_column on main; 999802 sorts after 9639/9625 and before 99991; renumbered from 99978 on 2026-12-24 because 99978 is zero_code_starters_portfolios_default on main; 999802 verified free on main and in this registry) Renumbered 99980->999802 on 2026-12-24: 99980 keeper is trust_settings_registry_guard in #4051 (claimed first, one number one owner); 999802 verified free on main, in this registry, in open-PR search and among active carriers, sorts immediately after 99980 and before the 9997 policy sweep and the 9998 definer patch. |
| 99972 | approval_escalation_wiring | #4289 (approval-escalation hourly loop wired behind gated('approval_escalation') and seeded OFF fail-closed; activation only through the loop-activation screen 99984 with approvals.engine as second lock; renumbered from 99983 on 2026-12-23 because 99983 is push_subscriptions_job_monitor in #4319; 99972 verified free on main 857ece01d963; defines no function, table or policy) Renumbered from 99985 on 2026-12-23: 99985 keeper is security_completion in #4375 (collision among open carriers); 99972 verified free on main and among carriers active since 2026-12-22. |
| 10140 | report_visibility | #3957 (report visibility by role, Report Center panel and API) |
| 99987 | ai_cost_ledger | #4059 (renumbered from 9986 on 2026-12-19: 9986 keeper is external_integrations_slack in #3883; 99987 verified free on main and reserved here before the renumber) |
| 99997 | ai_governance_default_on | #4059 (ARCH46-32: ai_cfg governance defaults on in the database too, stored exact-old-default sections move on, customised sections untouched; renumbered from 99993 on 2026-12-22, 99993 is committee_policy_links_guard on main; sorts after 9984/99987 so the default-on patch is final) |
| 99998 | arch46_global_rate_ai_month_cap | #4059 (ARCH46-25: rate.global_per_minute + rate.global_ip_per_minute join the ops.limits catalogue and ai_cost_month() sums the 99987 est_cost ledger for limits.max_cost_per_month; renumbered from 99994 on 2026-12-22, 99994 is integration_circuit_deadletter; sorts after 99987 whose column it reads) |
| 99999 | arch46_upload_ai_memory | #4059 (ARCH46-24: upload.* parser ceilings + heavy-payload memory budget join the ops.limits catalogue; renumbered from 99996 on 2026-12-22 to keep the 99997/99998/99999 order after main took 99993/99994; sorts after 99998 whose catalogue patch it extends) |
| 99958 | automation_reliability_ops01_05 | OPS-01..OPS-05 (echo/ping-pong guard on the 4297/4298 intake, field-conflict policy + manual review queue, saga/compensation ledger, scoped service identities + ownership transfer, dry-run before activation; renumbered 99990 -> 99958 -> 99958 on 2026-12-23: 99990 is calendar_sync in #4319, and 99958 replays lexicographically before 4297/4298/9639 so the emit-door redefinition, outbox envelope columns, registry row and dry-run trigger would be overwritten/skipped on a fresh database; 99958 verified free on main and in the #4282/#4270/#4272/#4303/#1812/#4319/#4378/#4379 file lists, sorts after 4297/4298/9639/9991 and before the 9997/9998 sweeps, doors self-guard) Renumbered from 99980 to 99958 on 2026-12-24 per review sequence: 99958 verified free on main 5bc547f, in this registry, and among active carriers checked (#4380/#1812/#4302/#4394-#4403/#4330/#4319/#4303/#4272/#4268/#4267/#4058); distinct from 99959 (#1812) and 99966 (#4302); same lexicographic window after 4297/4298/9639/9991 and before the 9997/9998 sweeps. |
| 12701 | auto02_04_automation_suite | #4377 (AUTO-02 predictive SLA alerts, AUTO-03 zero-touch compliance packs, AUTO-04 nightly PMIS/ERP/Jira reconciliation; settings in automation_suite_settings guarded by admin.settings, no new permission or settings-registry key) |
| 99983 | paste_cap_display | E4 table paste rebuilt from #1993 (paste/fill-down cell cap `pastemax` 10 to 5000, default 500, on the table.display setting; patches table_display_seed/admin_set_table_display in place, defines no function, table or policy; sorts after 0852/9639 and before 99984 and the 9998 definer patch in lexicographic order; 99983 verified free on main 50d1afd7f9a6 and in this registry 2026-12-23; 99985 and 99990 are other carriers and untouched) |
| 99985 | security_completion | security completion carrier (per-secret permissions and rotation, build-trigger limits and attempt audit, signed mail bounce webhook with suppression, AI HITL policy; 99985 sorts after 9985 mobile build and 99983, before the 9999 catalogue migration; number verified free on main, #4066 and #4319 trees 2026-12-23) |
| 99976 | auto02_mail_kind_guard | #4377 (late guard: sla_predictive_alert joins mail_kind_catalogue after the 824 redefinition; 12701 replays before it in lexicographic order; renumbered from 99985 on the union with main 1c1582a86d6f because 99985 is security_completion on main, then from 99982 on the union with main 554ffccc8820 because 99982 is durable_job_circuit_settings on main; 99976 verified free in the main and branch trees and in this registry, sorts after 9957 and before the 9998 definer patch) |
| 9919 | manual_links_steering_proposals_absence_delegation | manual record links (source=manual) + register coverage, orphan structure/message-task/link-trigger proposals mirrored behind steering_* (the tables #4270/12623 does not cover), absence approval delegation from settings with creation/cancellation/expiry notices; 9919 verified free on main edf04208 and unmentioned in this registry, sorts after 0140/0560/0629/0922/12340/2895/9639 and before the 9979/9997/9998 sweeps in lexicographic order |
| 12703 | document_template_engine | #4379 (item 05 Unified Document & Template Engine; renumbered 2026-12-23 from 99990 because 99990 is reserved for calendar_sync in #4319 and collided with #4378 and #4380; 12703 verified free on main and in this registry before the renumber) |
| 99961 | document_engine_registry_guard | #4379 (late binding for 12703: 12703 replays before the 9639 settings registry in lexicographic order, so the document_engine registry declaration is bound here; 99961 verified free on main and in this registry, sorts after 9639 and before the 9997 policy sweep) |
| 99974 | day0_sector_blueprints | Day-0 onboarding wizard (positions/connectors/initial-data/activation steps over 9962) and sector automation blueprints applied as automation flows; sorts after 99979 connector activation (#4320) and every door it reads, before the 9998 definer patch |
| 99962 | automation_control_tower | #4374 (renumbered from 100000 to 99985, then to 99962 on 2026-12-23: 99985 collides with #4375, and 99962 was verified free on main and in this carrier; 100000 replays lexicographically after 0955, before job_registry exists, so the silent_failure_monitor seed failed on a fresh database; 99962 sorts after 9995 and before 9996/99975, the 9997 policy sweep and the 9998 definer patch, so both sweeps stay final, with job_registry, settings and both app roles present) |
| 99963 | automation_tower_read_door | #4395 (tower read/scan repair: automation_tower_jobs_json definer door because job_runs is revoked from the app role, plus the missing definer grant on automation_silent_alerts from 99962; 99963 verified free on this tree and in this registry, sorts after 99962 and before the 9997 policy sweep and the 9998 definer patch) |
| 12702 | outbound_suppression_self_healing | items 03 + AUTO-01 (unified bounce/suppression for every outbound channel + connector self-healing; #4378; renumbered from 99990 on 2026-12-23 because 99990 is calendar_sync_google_outlook in #4319 and collides with #4379/#4380; sorts after 12622, before 1290; replays before 99994 so circuit references are guarded)  Guarded fresh-database replay: 12702 sorts before 612/4038/9639/151, so its outbound enqueue trigger, registry declarations and final data-reset classification are bound by 999945; job cadence 'hourly' (1097 closed set) |
| 999945 | outbound_suppression_self_healing_guard | items 03 + AUTO-01 late binding for 12702 (#4378; sorts after 99993 and before 99994 in lexicographic order, so outbound_deliveries + channel, settings_registry and the final data_reset_plan all exist; installs z_outbound_suppression_guard, declares outbound.suppression + integrations.self_healing, classifies the four tables for data reset, grants reset owners; defines no function or table and no policy applies to PUBLIC, so the 9997 policy sweep and 9998 definer patch stay final; number verified free on the #4378 tree and in this registry 2026-12-23) |
| 10182 | settings_system | #4009 (rebuilt wave4c on main a169f33523a3) |
| 9944 | settings_system_registry_guard | #4009 (rebuilt wave4c on main a169f33523a3) |
| 10361 | pmo_settings_digest | #3981 (rebuilt wave4c on main 7cbbb3ced98d) |
| 9912 | pmo_settings_digest_registry_guard | #3981 (rebuilt wave4c on main 7cbbb3ced98d) |
| 99973 | pmo_settings_digest_doors | #4289 (C2-6 digest write doors: admin-gated settings save and send, self-only board-member unsubscribe, audited; sorts after 10361/9640/9912 and 99972, before the 9997 policy sweep and the 9998 definer patch, in lexicographic order; 99973 verified free on this tree and in this registry) |
| 10362 | pmo_settings_digest_unsubscribe_door | #4390 (red-main repair: #3981 wrote the digest settings directly in API code, which the architecture gate refuses; the save now goes through admin_save_setting and the non-admin board-member opt-out through this narrow definer door; 10362 verified free on main f5b85abe and in this registry, sorts after 10361) |
| 10363 | settings_changes_reader_filters | #4390 (red-main repair: log_audit_read learns entity_prefix and exclude_actor_id so the settings recent-changes section/exclude-mine filters run inside the reader before its LIMIT instead of dropping matching rows after it; same signature/scope/grants as 044, no table or policy; 10363 verified free on main a54424c6 and in this registry, sorts after 10362) |
| 99950 | project_board_steering | optional Project Board over steering_committees (scope_kind project, project_id + parent_committee_id, executive/senior_user/senior_supplier seats, governance.project_board_* keys off by default; sorts after 12340/921/922/4297/9639 and before the 9997 RLS sweep and 9998 definer patch; 99950 verified free on main 5bc547f and among open carriers 4394-4403); renumbered from 99965 on 2026-12-24 because 99965 is claimed by #4406 centralization (one number one owner); 99950 verified free on main 27613585d042 and in this registry and among the open wave carriers checked 2026-12-24 |
| 99957 | pmo_settings_digest_door | #4380 (C2-6 repair: audited definer doors pmo_settings_digest_save / pmo_settings_digest_notify for the digest settings row and its notification rows, guarded-keys triplet, registry owner_door; direct application-role writes to settings/notifications stay refused; renumbered from 99978 on 2026-12-24 because 99978 is zero_code_starters_portfolios_default on main e4176e56915a; 99957 verified free on main, in this registry, and among active carriers checked since 2026-12-23, sorts after 4919/9640/9912/10361 and before the 9997 RLS sweep and 9998 definer patch in lexicographic order) |
| 12707 | daily_plan_related_read_door | #4396 (Relationship & Trigger Impact View: daily_plan_related_plans(site) SECURITY DEFINER read door so the related/impact reader surfaces Daily Plans containing a site without any grant on the revoked daily_plans/daily_plan_rows tables (0149); refuses a caller with no signed-in actor and answers only for plans in regions the caller may see under the daily_plan module; 12707 verified free on main 15df5b43fa2e and in this registry 2026-12-24; no table, column or grant change, app_grants.sql unchanged) |
| 12704 | automation_activation_seen | #4394 (six review points: durable nightly reconciliation claim in automation_suite_settings.last_nightly_key + pmo_connector_seen refreshing pmo_connectors.last_seen_at on a proven-healthy connector; sorts after 12701 which creates automation_suite_settings; 12704 verified free on main 9a9a407343a0 and in this registry) |
| 99960 | settings_key_matrix | #4398 (settings key matrix over the 9639/9640 registry: one definition, owner door, shipped default, declared consumers and declared rollback per key in every domain; missing owner/consumers filled without guessing, generated settings_key_matrix_json reader; 99960 verified free on main and in this registry 2026-12-24, sorts after 9639/9640 and before the 9997 policy sweep and 9998 definer patch) |
| 99978 | zero_code_starters_portfolios_default | Zero-Code Starters: portfolios enabled by default as a direct project grouping (no programme layer), explicit admin off preserved; late binding after 2640 portfolio_json; starters templates in the Day-0 catalogue apply as ordinary automation flows |
| 12705 | authority_tolerance_matrix | #4401 (Authority & Tolerance Matrix settings-engine key governance.authority_matrix, off by default; 12705 verified free on main and in this registry 2026-12-24; replays before settings/settings_registry/audit_log in lexicographic order so every seed insert is to_regclass-guarded and code defaults cover fresh installs) |
| 99964 | authority_matrix_registry_guard | #4401 (late binding for 12705: 12705 replays before the 9639 settings registry in lexicographic order, so the governance.authority_matrix registry declaration is bound here; 99964 verified free on main and in this registry 2026-12-24) |
| 9689 | authority_matrix_registry | #4401 (declares governance.authority_matrix in settings_registry after 9639/9640; 12705 replays before the registry exists so its guarded declaration is skipped on fresh installs; 9689 verified free in this registry 2026-12-24) |
| 12708 | contractors_vendors_gateway | contractors/vendors gateway carrier 1 (external identity bound to the existing contractors register company, CONTRACTOR_TEAM_LEADER capped at data_entry level entry with can_hold_matrix_levels=false and no internal team_lead capability, SUPPLIER_VIEWER read-only, external_assignments the only isolation source opening after work actually started and locking on PO/WO close/suspend/cancel, short HMAC-signed invitation over the existing invitation engine with MFA required/enforced, default-deny route guard, forced RLS, off by default; renumbered from 12704 on the union with main c637b879ab86 because 12704 is automation_activation_seen on main (#4394); 12708 verified free on main c637b879ab86, in this registry and among open carriers #4402-#4408 and in this registry 2026-12-24, sorts after 12311/12312 and before the 9639 settings registry in lexicographic order) |
| 999681 | external_gateway_registry_guard | contractors/vendors gateway carrier 1 late binding for 12708 (security.external_gateway settings-registry declaration bound after 9639 exists; sorts after 9639 and before the 9997 policy sweep and 9998 definer patch in lexicographic order; renumbered from 99971 on the union with main c637b879ab86 because 99971 is centralization_demix_field_acceptance in open carrier #4406; 999681 verified free on main c637b879ab86, in this registry and among open carriers #4402-#4408 and in this registry 2026-12-24; defines no function or table and no policy applies to PUBLIC) Renumbered from 99968 to 999681 on 2026-12-24: 99968 collided among open carriers #4412/#4414/#4417 (also #4418); 999681 verified free on main 0e11e84ae20e, in this registry and among open carriers #4397-#4422, sorts in the same lexicographic slot after 99967 and before the 9997 policy sweep and 9998 definer patch. |
| 12730 | contractors_vendors_portal_workspace | contractors/vendors gateway carrier 2 (one task workspace in the existing web app and mobile shell over external_portal_members synced from the carrier 1 external identity, own tasks only, date proposals into internal approval, documents through the existing documents engine, related procurement with the existing 3-way match, signed download links re-checked at redemption, offline flush guard; contractors_portal switches all off by default; 12730 verified free on main c637b879ab86, in this registry and among open carriers #4402-#4408; sorts after 12708 so the identity bridge binds) |
| 999691 | contractors_gateway_automation | contractors/vendors gateway carrier 3 (portal.* settings declared once in the settings registry, all OFF/manual until admin activation, QA_ASSURANCE routing role seeded unassigned and code-locked; renumbered from 100001 on the union with main c637b879ab86 because a six-digit number is outside the migration allocation ranges and replays lexicographically before the settings registry and role presets it binds; 999691 verified free on main c637b879ab86, in this registry and among open carriers #4402-#4408, sorts after 9639 and before the 9997 policy sweep and 9998 definer patch) Renumbered from 99969 to 999691 on 2026-12-24: 99969 collided among open carriers #4415/#4416; 999691 verified free on main 0e11e84ae20e, in this registry and among open carriers #4397-#4422, sorts in the same lexicographic slot after 99967 and before the 9997 policy sweep and 9998 definer patch. |
| 999682 | contractors_portal_registry_guard | contractors/vendors portal workspace carrier 2 late binding for 12730 (contractors_portal settings-registry declaration bound after 9639 exists; sorts after 9639 and before the 9997 policy sweep; 999682 verified free on main and in this registry 2026-12-26) |
| 97031 | onprem_pull_updater | items 118-123 (On-Prem Pull Updater: host service outside the API pulls a signed manifest/package or imports one air-gapped bundle; Ed25519 + SHA-256, anti-rollback, backup, expand/health/contract, automatic rollback; updater_runs + updater_events Outbox, updater.* settings-engine keys off/empty by default; 9703 verified free on main c637b879ab86 and in this registry 2026-12-24, sorts after 9640 settings engine and before the 9997 policy sweep and 9998 definer patch) Renumbered from 9703 on 2026-12-25 (item 33 migration collisions). Single owner settled 2026-12-25: this carrier #4417 is the sole survivor and sole owner of the on-prem updater migration at 97031 and of the support migrations 9704+999683 (items 118-129 in one carrier); #4411 (9703) is a contained duplicate of the updater half (byte-identical except the migration number) and #4409/#4418 (999673/999684) are the alternative implementation, none of which is merged or closed before this survivor merges and line-by-line containment is proven, so no carrier is broken and no second copy of this content lands. 97031 verified free on main, in this registry and in open-carrier search; sorts after 9640 and before 9704 and the 9997 policy sweep / 9998 definer patch. |
| 9704 | support_centre_tickets_break_glass | items 124-129 (Support Centre + tickets TKT-YYYY-XXXX/P1-P4/scanned attachments/redacted diagnostics/email-webhook-airgapped-multi delivery with DLQ + break-glass over the 0291 delegation, off by default, 24h TTL cap, ticket ref required; support.* settings-engine keys; 9704 verified free on main c637b879ab86 and in this registry 2026-12-24, sorts after 9703/9640 and before the 9997 policy sweep and 9998 definer patch) |
| 999683 | support_mail_kind_guard | items 124-129 late guard (support_ticket joins mail_kind_catalogue after later redefinitions, the 99976 in-place pattern; 999683 verified free on main and in this registry 2026-12-24, sorts after 9704 and before the 9998 definer patch; defines no function, table or policy) Renumbered from 99968 to 999683 on 2026-12-24: 99968 collided among open carriers #4412/#4414/#4417 (also #4418); 999683 verified free on main 0e11e84ae20e, in this registry and among open carriers #4397-#4422, sorts in the same lexicographic slot after 99967 and before the 9997 policy sweep and 9998 definer patch. |
| 12711 | governance_roles_seed | standard governance role templates (QA_ASSURANCE, BENEFIT_OWNER, RISK_MANAGER, CHANGE_MANAGER, SUPPLIER_VIEWER; PMO_MANAGER and SPONSOR already exist in 12311 and are not re-seeded; least-privilege defaults, no new roles table, no project_members change; renumbered from 12706 on 2026-12-25: 12706 keeper is pmo_command_center_nav in #4402 on main, one number one owner; 12711 verified free on main, in this registry and among active carriers, same 127xx lexicographic window after 12311 and before the 9997 RLS sweep) |
| 999693 | ai_registry_citations_eval | item 81, decision 551 (AI registry + citations + eval enforcement, HITL mandatory, shipped OFF; renumbered from 99966 on the union with main c637b879ab86 because 99966 is m365_files_sharepoint_onedrive on main; 999692 verified free on main and among open carriers 2026-12-24, sorts after 9937/99966 and before the 9997 policy sweep and 9998 definer patch) Renumbered from 99969 to 999692 on 2026-12-24: 99969 collided among open carriers #4415/#4416; 999692 verified free on main 0e11e84ae20e, in this registry and among open carriers #4397-#4422, sorts in the same lexicographic slot after 99967 and before the 9997 policy sweep and 9998 definer patch. Renumbered from 999692 on 2026-12-25 (item 33 migration collisions): 999692 keeper is the dedicated item-81 carrier #4416, one number one owner; this union carrier keeps a byte-identical-mirror, safe-to-repeat copy at 999693 (verified free on main, in this registry and in open-carrier search; sorts after 999692 and before the 9997 policy sweep / 9998 definer patch). |
| 12706 | pmo_command_center_nav | #4402 (PMO Command Center nav catalogue row only; no table, register or engine; renumbered from 12705 on the union with main 2ee60841d43d because 12705 is authority_tolerance_matrix in #4401 on main; 12706 verified free on main and in this registry 2026-12-24, sorts after the 0081 catalogue and the 12701-12705 series) |
| 9700 | what_if_scenarios | #4423 sole What-If carrier, items 80+137 (saved What-If scenarios for the site Gantt: what_if_scenarios/what_if_adjustments/what_if_scenario_events, save/compare/approve/apply planned dates only, what_if.completion settings off by default, Outbox events; creates the register 9648/9694 already reference behind guards; ui.features whatif section folded from #4422 into this migration only, no 999946 migration; 9700 verified free on main and in this registry 2026-12-24) |
| 99965 | event_coverage_registry | #4397 (Event Coverage Registry: all 11 core units emit through automation_emit_event into the Outbox, coverage triggers on the 8 units that had no emitter, registry table classified KEEP in data_reset_plan; renumbered from 99963 on 2026-12-24 because 99963 is automation_tower_read_door (#4395) and 99964 is authority_matrix_registry_guard (#4401) on main c637b879; 99965 verified free on main c637b879 and in this registry, sorts after 99964 and before 99966 and the 9997 policy sweep and 9998 definer patch) |
| 99990 | google_meet_search_path | #4057 sole owner (verified live 2026-12-24: #4057 carries 99990_google_meet_search_path; the former calendar_sync_google_outlook claimant in #4319 is renumbered to 99967, so 99990 has exactly one claimant) |
| 99951 | link_trigger_proposal_loop | #4403 (link-trigger proposal loop closure: applying a proposal emits exactly one deduped automation event through the one Outbox door (origin/correlation envelope for the OPS-01 echo guard in #4380); steering mirror already from 9919; sorts after 9919/4297/4298 and before the 9997 policy sweep and 9998 definer patch; renumbered from 99963 on 2026-12-24 after collision with #4397 event_coverage_registry, then from 99964 because 99964 is authority_matrix_registry_guard in #4401; 99951 verified free on main 084ebe16afe363ff7d96bdb91080c71e7ee98e62 and in this registry) |
| 202612310901 | project_initiation_orchestration | #4450 (renumbered from 999715 on the union with main b8159965: the ARC-05 naming gate refuses a new legacy number and timestamp order replays after legacy 999997, so this migration carries the final automation-outbox definitions while 999997 stays byte-identical to main for the installer checksum gate; Master decision 585 items 162-169, project founding chain PLC -> initiation plans -> WBS -> stage gates -> steering on existing tables only, settings OFF by default, can_execute hard false; 202612310901 verified free on main b8159965 and in this registry 2026-12-31; mirror db/sql/202612310901_project_initiation_orchestration.sql byte-identical) |
| 999641 | field_assignments_centralization | centralization items 1-7 (Master decision 548): field_assignments register separated from procurement, bookings site/project-scoped with vehicles global, custody balances by project, unified Outbox events, renewal/closure lifecycle job; renumbered from 99964 on the union with main 8aa6b3638713 because 99964 is authority_matrix_registry_guard on main; 999641 verified free on main and in this registry 2026-12-24, sorts after 99963 and before the 99964 guard and before the 9997 policy sweep and 9998 definer patch in lexicographic order |
| 999651 | centralization_inventory_project_isolation | centralization items 59-61,63 (Master decision 549): staff_competencies definition seeded, risks/meetings/contract_boq/tenders site/project-scoped with backfill, daily_plan_rows project isolation; renumbered from 99965 on the union with main 8aa6b3638713 because 99965 is event_coverage_registry in #4397; 999651 verified free on main and in this registry 2026-12-24, sorts after 999641 and before the 9997 policy sweep |
| 999671 | centralization_lifecycle_owner_holders | centralization items 62,64,65 (Master decision 549): owner_unit/register_class on every definition, field record_types restriction, lifecycle Outbox events, L1/L2 holders for empty cells; renumbered from 99967 on the union with main 8aa6b3638713 because 99967 is onprem_pull_updater in #4409; 999671 verified free on main and in this registry 2026-12-24, sorts after 999651 and before the 9997 policy sweep |
| 999711 | centralization_demix_field_acceptance | centralization items 66-68: de-mixed registers (applies_to_types/deprecated_by, single-source rules, generalized site_link optional), Field mode server validation, one unified Outbox event per register change folded into the outbound trigger; renumbered from 99971 on the union with main 8aa6b3638713 because 99971 is sso_registry_reset_guard in #4058; 999711 verified free in this registry and tree 2026-12-24, sorts after 99970 and before 99972 and before the 9997 policy sweep and 9998 definer patch in lexicographic order |
| 999531 | push_mail_activation | #4330 items 23-24 (Push VAPID generation/test/subscription administration and mail API providers Resend/SendGrid/Mailgun in the sealed transport store; renumbered 99952->99953->999531 on 2026-12-24 because 99952 is sso_registry_reset_guard in #4058, reserved for #4058 before #4330 took it on the union with main 77cf89368f06 (#4403 took 99951 link_trigger_proposal_loop; earlier moves 99984->99980->99973->99978->99963->99965->99951->99952 as main/other carriers took each number); 999531 verified free on main 77cf89368f06, in this registry and in open carriers scanned (4058/4268/4272/4303/4319/4380/4404-4426), sorts after 99901/99951/99952 so the transport effective_enabled truth it extends is final, and before the 99957/99958 (#4380), 99959 (#1812), the 9997 policy sweep and the 9998 definer patch; mirror db/sql/999531_push_mail_activation.sql byte-identical) Renumbered 99953->999531 on 2026-12-24: 99953 keeper is calls_embedded_livekit in #4267 (claimed first, one number one owner); 999531 verified free on main, in this registry, in open-PR search and among active carriers, sorts immediately after 99953 and before the 9997 policy sweep and the 9998 definer patch. |
| 999694 | ai_ask_portfolio_audit | #4268 (item 131: ask_portfolio_scope definer door proves/derives the portfolio scope of every AI/Ask request -- named portfolio needs pmo_portfolio_members membership or System Admin, named project needs project_members membership and yields its one portfolio, both must agree; ai_calls.portfolio_id + can_execute hard-false CHECK, ai_call_trace stamps the scope additively; 999694 verified free on this tree and in this registry 2026-12-25, sorts after 999693 and before the 9997 policy sweep and 9998 definer patch in lexicographic order) |
| 999695 | change_control_loop | gap 1 of 6 (2026-12-25): approved change_control register record drives baseline draft/cost/EVM/risk with one Outbox event, tolerance/CCB enforced from the register approval path over steering_committees/authority_matrix, PMO layer folded onto the one register, four CCB holes closed (foreign-project enforcement, direct status minting + non-member deciding, What-If belonging, AI module permission); 999695 verified free on main c33874e39105 and in this registry, sorts after 9692/9700/12340/12705 and before the 9997 policy sweep and 9998 definer patch in lexicographic order |
| 999992 | ai_governed_actions | ai-actions backend staging 2026-12-25 (Ahmed governed AI actions: proposal lifecycle over ai_write_requests, settings ai.actions.* in the key matrix, durable-job ProposalExecutor; 999992 verified free on main a81299646022, in this registry and in the tree, sorts after 999991 and before 99999 in lexicographic order; mirror db/sql/999992_ai_governed_actions.sql byte-identical) |
| 999997 | payment_milestone_po_ipc | Payment Milestone linked to contract/PO/IPC (Ahmed, Coding priority 1, 2026-12-25): tranche over the existing Invoices register (milestone_code, existing procurement_record_id order, optional contract_id, payment_milestone_pct), IPC as invoice_kind IPC + ipc_no emitted deduped through the one automation_emit_event Outbox; optional from Settings finance_hub.payment_milestones default OFF, computational milestone weight only while finance_hub.payment_milestone_weight_computational is ON; originally claimed 2026-12-25. Renumbered 999994->999997 on 2026-12-25 by Ahmed order: 999994 keeper is grid_power_pr_parity in the older #2836 (one number one owner); 999997 verified free on main, in this registry, in open-PR search and among recent open carriers, sorts after 999991, 999995 and 999996 (#4449) and before 99999_ in lexicographic order; mirror db/sql/999997_payment_milestone_po_ipc.sql byte-identical. |
| 999901 | engine_priority_defaults_derive_gate | #4425 (item 29: canonical engine priorities in automation_tower_cfg defaults and stored exact-old-seeded settings, derive_values gated by the tower master/derive_rules switches; renumbered from 99990 on the union with main a81299646022 because 99990 is google_meet_search_path, sole owner #4057 in this registry; 999901 verified free on main a81299646022 tree and in this registry and in #4303 file list 2026-12-25, sorts after the 9998 definer patch and before 99990_google_meet_search_path and 99991, so the cfg/derive definitions are final; row added with 999995 in the same carrier) |
| 999998 | automation_tower_emit_gate | #4425 (item 29 remainder: tower master/automation_flows switch and unreadable tower settings suppress automation_emit_event/automation_emit_dispatch/automation_outbox_drain fail-closed, events queued/staying pending in the one Outbox, audited; doors patched in place so 99958/99965/99977/99994 behaviour survives; sorts after 99998 and before 99999/9999_site_health_card, hence after 999901 cfg and 99994 drain; 999995 verified free on main a81299646022 tree+registry and in #4303 file list on 2026-12-25 (earlier check on main 5e329e866c26 and open carriers #4404-#4429/#4330/#4319/#4303/#4272/#4268/#4267)); renumbered from 999995 on 2026-12-25 because 999995 is grid_power_pr_execution_pick_notify, sole owner #2836; 999998 verified free on main and in this registry (999993/999994/999995 #2836, 999996 #4449, 999997 #4452) |
| 999687 | absence_notify_delegation_scan | #4417 API repair: app_user_delegations resolves user/role/group targets through indexed branches (deleg_effective only on targeting rows) and rsn_notify_absence materialises candidates before rsn_leads_person; identical recipients/notices/grants, measured rsn_notify_absence 163 s+ -> 0.2 s at 3004 users/3001 delegations; sorts after 074/3032/9919 and before the 9997 RLS sweep and 9998 definer patch; 999685 verified free on main e7fc77780e5b, on this branch and in this registry 2026-12-25 Renumbered 999685 -> 999687 on 2026-12-25 (wave 1 union with main f86a6c403213): 999685 keeper is qr_labels in #4456 (one number one owner); 999687 verified free on main f86a6c403213, in this registry, in recent open carriers #4407-#4456 and in open-PR/code search; sorts after 999685/999686 and before 999691 and the 9997 RLS sweep / 9998 definer patch; mirror db/sql/999687_absence_notify_delegation_scan.sql byte-identical. |
| 999685 | qr_labels | Master item 178 (decision 601): QR labels with opaque token, rotate/revoke, scan log, audit and Outbox over sites, warehouse lots/serials, tools_equipment, vehicles, as_built and deliverables; off by default; renumbered from 99968 on 2026-12-25 (wave1): 99968 is push_subscriptions_job_monitor in open #4319 (one number one owner); 999685 verified free on main e38d30f1e0a3, in this registry and in open-PR search (999681 #4412, 999682 #4414, 999683 #4417); sorts after 9639 settings registry and before the 9997 policy sweep and 9998 definer patch |
| 999999 | register_effects_outbox | #4439 (items 173-177, owner decision 2026-12-25: post-approval register effects tenders->contract, acceptance failed->snag, warranty->CWO, daily->EVM through the existing automation_event_outbox, off by default under automation.orchestration; link_triggers stay manual/suggestive; no new table; renumbered from 999998 on 2026-12-25 because 999998 is owned by #4425 automation_tower_emit_gate; 999999 verified free in this registry, sorts after 4297/4298/9636/9923 and the 9997/9998 sweeps) |
| 999842 | marketplace_approver_apply | #3345: full settings-row delete for marketplace.remote_catalog (one catalog door) and installer role removed from marketplace approvals (approver applies); no payment engine/checkout table (payments are the one Activation gateway); sorts after 999841 and before the 99985/9999 sweeps; 999842 verified free in this registry 2026-12-27 || 12731 | settings_changed_single_owner | item 327; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 12732 | settings_labels_backfill | item 327/335; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 12734 | queue_engine | items 326+331 unified event/queue on automation_event_outbox; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346; sorts after 12733 and before 9999991 |
| 9999990 | automation_actor_gate | batch 1A #4521 (ARC-09/AUTO-02/AUTO-05/AUTO-19): automation_audit_write job-actor door, dotted event validation + normalised dispatch match, engines kill-switch/dry-run gate; sorts after 999998 and before 9999991; mirror db/sql/9999990_automation_actor_gate.sql byte-identical |
| 9999991 | audit_relations_automation | items 337+338 central settings guard/FK/link gaps/delete matrix/lineage; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346; 7-digit, sorts before 999999_register_effects_outbox |
| 9999993 | escalation_retention_scheduler | items 339+341+343+344; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 9999994 | rls_check_completion | item 333 FORCE RLS/CHECK completion; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 9999995 | attachments_engine | item 339 attachment owner registry; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 99999980 | ext_integration_kinds | INT-01 #4142: one kinds table governs external integrations, jira stored kind, kind CHECK becomes FK to ext_integration_kinds; mirror db/sql/99999980_ext_integration_kinds.sql byte-identical |
| 99999981 | settings_unification_central_guard | items 336+345 ratchet remainder executed in #4529: one central settings guard trigger reading guarded+validation from settings_registry (375 per-key triggers dropped, 128 guarded keys declared), five persisted domain settings pairs migrated into settings_scoped(domain)+settings_history and dropped, registry labels backfilled for every key, settings engine keys/coverage doors; 9999996 verified free on main 7391012dc86d tree and in this registry 2026-12-28; sorts after 9999995 and before 999999_register_effects_outbox; mirror db/sql/99999981_settings_unification_central_guard.sql byte-identical Renumbered 9999996 -> 99999981 2026-12-28 (review surgical fix): 9999996 keeper is another carrier/main (one number, one owner); 99999981 verified free on main 2cbcc43baa7a, in this registry and in known open carriers #4521-#4550; mirror byte-identical. |
| 9999998 | workspace_external_name | PR5 #4525 item 330: visible name Workspace (ui.product_name default, delay party, register labels, Connect bundle id, stored function bodies); verified free 2026-12-28 on main 7391012dc86d tree and in this registry; mirror db/sql/9999998_workspace_external_name.sql byte-identical |
| 999608 | automation_task_actions | AUTO-12 batch 1C on feat/batch1c-loops: task_create/task_complete action types, automation_flow_task_action_errs + admin_automation_flow_save_v2 (survive fresh install order), automation_flow_task_runs ledger FORCE RLS, executor + drain deduped (site,task_def,source), multi-level never auto-completed, approval auto-link empty task_id; mirror db/sql/999608_automation_task_actions.sql byte-identical  Renumbered from 12843 on the union with main 2cbcc43baa7a: 12843 replays before the doors it binds on a fresh database; 999608 sorts after them and before the 9997/9998 sweeps. |
| 999609 | link_rules_open_draft | AUTO-17 batch 1C on feat/batch1c-loops: automation_link_rules FORCE RLS action_kind open_draft, approval opens one target draft with prefill + link_field, register_chain_rules_convert, seeded issues->risks OFF, link_triggers columns guarded; mirror db/sql/999609_link_rules_open_draft.sql byte-identical  Renumbered from 12847 on the union with main 2cbcc43baa7a: 12847 replays before the doors it binds on a fresh database; 999609 sorts after them and before the 9997/9998 sweeps. |
| 999610 | automation_task_legacy_chain_retire | AUTO-12/AUTO-17 tail on feat/batch1c-loops (#4540): automation_task_bind delegates the legacy admin_automation_flow_save to save_v2 so direct legacy saves accept task_create/task_complete (bound at migration end on upgrade, at API boot on fresh install where 999610 replays before 4297/99977); register_chain_rules_retire converts, proves every source row has its link rule, then drops the chain table (counted no-op where absent, as on main); 999610 verified free on main 6da8fde545bb tree and in this registry 2026-12-28; mirror db/sql/999610_automation_task_legacy_chain_retire.sql byte-identical  Renumbered from 12902 on the union with main 2cbcc43baa7a: 12902 replays before the doors it binds on a fresh database; 999610 sorts after them and before the 9997/9998 sweeps. |
| 999606 | automation_core | batch 1C path A (AUTO-03/01/07/06/20/21/22/13): claim-guard canonical occurrence + fail-closed conditions + core create/fill/assign/transition executor + unified run log + chain-pack state; 999606-12839 reserved for this path, verified free on main 6da8fde545bb and in carriers #4521/#4526/#3169/#4449 file lists 2026-12-28; sorts before 4297 in lexicographic order so binding is automation_core_bind() at migration end (upgrade) and API boot (fresh)  Renumbered from 12830 on the union with main 2cbcc43baa7a: 12830 replays before the doors it binds on a fresh database; 999606 sorts after them and before the 9997/9998 sweeps. |
| 999607 | automation_create_door_unwired_drop | AUTO-07/AUTO-21 tail on feat/batch1c-automation-core (#4539): automation_create_draft is the one automation draft door (definition/scope checks, reg_clean_data + reg_merge_data, levels, entry holder, reg_step, reg_audit; fa_new_draft verified absent on main 6da8fde545bb) and automation_core_execute create calls it instead of a bare insert; automation_tail_bind drops the four unwired 8105 action functions and the dead automation.actions setting (migration end on upgrade, API boot on fresh install); run log gains guarded automation_runs/escalation_events branches; 999607 verified free on main 6da8fde545bb tree and in this registry 2026-12-28; mirror db/sql/999607_automation_create_door_unwired_drop.sql byte-identical  Renumbered from 12901 on the union with main 2cbcc43baa7a: 12901 replays before the doors it binds on a fresh database; 999607 sorts after them and before the 9997/9998 sweeps. |
| 999611 | asset_register | asset register carrier (REL-14 asset register over asset_lifecycle, REL-15 automatic creation from warehouse issue/as-built/handover, REL-16 asset PM plans with calendar/meter triggers, REL-24 decommission disposal; settings assets.* off by default; 999611 verified free on main 6da8fde545bb, in this registry and in open-PR search 2026-12-28; sorts after 12730 and before 2200 in lexicographic order, so later tables are guarded)  Renumbered from 12800 on the union with main 2cbcc43baa7a: 12800 replays before the doors it binds on a fresh database; 999611 sorts after them and before the 9997/9998 sweeps. |
| 999629 | rel_tail_qr_mapping_parity | REL-17/18/25 tail on feat/rel-17-25-relations-closure (#4537): rel_tail_bind re-applies the QR asset CHECK and qr_entity_info asset branch at API boot (999629 replays before 999685 on fresh install) plus steering votes/meetings union views; rel_link_mapping_queue exact-code candidates and rel_register_links_reenforce orphan-free switch with counts; engine_family_parity live family-vs-union proof (physical per-family merge remains a merged-base release); 999629 verified free on main 6da8fde545bb tree and in this registry 2026-12-28; mirror db/sql/999629_rel_tail_qr_mapping_parity.sql byte-identical  Renumbered from 12900 on the union with main 2cbcc43baa7a: 12900 replays before the doors it binds on a fresh database; 999629 sorts after them and before the 9997/9998 sweeps. |
| 9999996 | automation_activation | AUTO-18 #4521: automation_activation_status prerequisites/queue + admin_automation_activate levels notify_only/assist/full/off reversible with prior restore, bus minute cadence; 9999996 verified free in this registry and the #4051/#4414/#4521 trees 2026-12-28 (9999990 #4521, 9999995 #4414, 9999997 #4051, 9999998 #4525); mirror db/sql/9999996_automation_activation.sql byte-identical |
| 9999999 | orphan_settings_wired | items 334+335 orphan settings wired to production readers; renumbered from 12733 on 2026-12-28 in the union with main 6da8fde545bb because 12733 sorts before 9639_settings_registry/9938_engine_settings_registry and public.settings_registry did not exist when it ran on a fresh database; 9999999 verified free in the union tree and in this registry, sorts after 9999998_workspace_external_name; mirror db/sql/9999999_orphan_settings_wired.sql byte-identical; engines-11pr batch, items 326-346 |
| 202612310701 | pmo_demand_force_copy | #4542 (renumbered from 12870 on the union with main 2cbcc43baa7a: 12870 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999618 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310701_pmo_demand_force_copy.sql byte-identical) Renamed from legacy 999618 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310701_pmo_demand_force_copy.sql byte-identical. |
| 202612310702 | activation_packs_health | #4542 (renumbered from 12871 on the union with main 2cbcc43baa7a: 12871 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999619 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310702_activation_packs_health.sql byte-identical) Renamed from legacy 999619 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310702_activation_packs_health.sql byte-identical. |
| 202612310703 | wbs_templates_content_vendor | #4542 (renumbered from 12872 on the union with main 2cbcc43baa7a: 12872 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999620 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310703_wbs_templates_content_vendor.sql byte-identical) Renamed from legacy 999620 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310703_wbs_templates_content_vendor.sql byte-identical. |
| 202612310704 | milestone_ledger_launch_cards | #4542 (renumbered from 12873 on the union with main 2cbcc43baa7a: 12873 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999621 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310704_milestone_ledger_launch_cards.sql byte-identical) Renamed from legacy 999621 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310704_milestone_ledger_launch_cards.sql byte-identical. |
| 202612310705 | settings_health_job_gate_presets | #4542 (renumbered from 12874 on the union with main 2cbcc43baa7a: 12874 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999622 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310705_settings_health_job_gate_presets.sql byte-identical) Renamed from legacy 999622 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310705_settings_health_job_gate_presets.sql byte-identical. |
| 202612310706 | pmo_settings_tail_closure | #4542 (renumbered from 12936 on the union with main 2cbcc43baa7a: 12936 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999623 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310706_pmo_settings_tail_closure.sql byte-identical) Renamed from legacy 999623 to a YYYYMMDDHHMM timestamp on the union with main c309e88e (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main c309e88e tree and in this registry 2026-12-31; mirror db/sql/202612310706_pmo_settings_tail_closure.sql byte-identical. |
| 202612310601 | pmo_gate_assurance_evidence_guard | #4543 (renumbered from 12860 on the union with main 2cbcc43baa7a: 12860 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310601 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310601_pmo_gate_assurance_evidence_guard.sql byte-identical) Renamed from legacy 999612 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310601_pmo_gate_assurance_evidence_guard.sql byte-identical. |
| 202612310602 | pmo_control_tower_scan | #4543 (renumbered from 12861 on the union with main 2cbcc43baa7a: 12861 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310602 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310602_pmo_control_tower_scan.sql byte-identical) Renamed from legacy 999613 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310602_pmo_control_tower_scan.sql byte-identical. |
| 202612310603 | pmo_telecom_metrics_correct | #4543 (renumbered from 12862 on the union with main 2cbcc43baa7a: 12862 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310603 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310603_pmo_telecom_metrics_correct.sql byte-identical) Renamed from legacy 999614 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310603_pmo_telecom_metrics_correct.sql byte-identical. |
| 202612310604 | pmo_spi_value_control_registry | #4543 (renumbered from 12863 on the union with main 2cbcc43baa7a: 12863 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310604 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310604_pmo_spi_value_control_registry.sql byte-identical; union with main 519a33ea 2026-12-31) Renamed from legacy 999615 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310604_pmo_spi_value_control_registry.sql byte-identical. Settings KEEP classification unchanged, no content loss. |
| 202612310605 | pmo_gate_executions_plc_tick | #4543 (renumbered from 12864 on the union with main 2cbcc43baa7a: 12864 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310605 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310605_pmo_gate_executions_plc_tick.sql byte-identical) Renamed from legacy 999616 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310605_pmo_gate_executions_plc_tick.sql byte-identical. |
| 202612310606 | pmo_gate_auto_error_governance_owner | #4543 (renumbered from 12933 on the union with main 2cbcc43baa7a: 12933 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 202612310606 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/202612310606_pmo_gate_auto_error_governance_owner.sql byte-identical) Renamed from legacy 999617 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); timestamp phase replays after all legacy migrations in lib-migrate order, verified free on main 519a33ea tree and in this registry 2026-12-31; mirror db/sql/202612310606_pmo_gate_auto_error_governance_owner.sql byte-identical. |
| 999600 | settings_registry_schema_owner | #4541 (renumbered from 12850 on the union with main 2cbcc43baa7a: 12850 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999600 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999600_settings_registry_schema_owner.sql byte-identical) |
| 999601 | license_evaluation_day0 | #4541 (renumbered from 12851 on the union with main 2cbcc43baa7a: 12851 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999601 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999601_license_evaluation_day0.sql byte-identical) |
| 999602 | settings_transfer | #4541 (renumbered from 12852 on the union with main 2cbcc43baa7a: 12852 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999602 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999602_settings_transfer.sql byte-identical) |
| 999603 | settings_effective_scopes | #4541 (renumbered from 12853 on the union with main 2cbcc43baa7a: 12853 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999603 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999603_settings_effective_scopes.sql byte-identical) |
| 999604 | readiness_switches_consumers | #4541 (renumbered from 12854 on the union with main 2cbcc43baa7a: 12854 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999604 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999604_readiness_switches_consumers.sql byte-identical) |
| 999605 | settings_pmo_enforce_scopes | #4541 (renumbered from 12932 on the union with main 2cbcc43baa7a: 12932 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999605 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999605_settings_pmo_enforce_scopes.sql byte-identical) |
| 999624 | rel17_entity_kinds_link_types | #4537 (renumbered from 12810 on the union with main 2cbcc43baa7a: 12810 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999624 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999624_rel17_entity_kinds_link_types.sql byte-identical) |
| 999625 | rel18_register_links_typed_enforced | #4537 (renumbered from 12811 on the union with main 2cbcc43baa7a: 12811 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999625 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999625_rel18_register_links_typed_enforced.sql byte-identical) |
| 999626 | rel19_fk_polymorphic_closure | #4537 (renumbered from 12812 on the union with main 2cbcc43baa7a: 12812 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999626 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999626_rel19_fk_polymorphic_closure.sql byte-identical) |
| 999627 | rel20_evidence_restrict_void | #4537 (renumbered from 12813 on the union with main 2cbcc43baa7a: 12813 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999627 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999627_rel20_evidence_restrict_void.sql byte-identical) |
| 999628 | rel25_engine_unification_views | #4537 (renumbered from 12814 on the union with main 2cbcc43baa7a: 12814 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999628 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999628_rel25_engine_unification_views.sql byte-identical) |
| 999630 | rel_tail_closure | #4537 (renumbered from 12939 on the union with main 2cbcc43baa7a: 12939 replays lexicographically before the 9639 settings registry / 9672 PMO automation / 8853 roles it binds, so a fresh database failed; 999630 verified free in the main tree and this registry, sorts after those doors and before the 9997 policy sweep and 9998 definer patch; mirror db/sql/999630_rel_tail_closure.sql byte-identical) |
| 99999984 | wave0_definer_grants_settings_mask | Wave 0 ARC-01/ARC-02/SET-05/SET-11 (SSO proof SELECT for sham_identity_owner; derived sham_definer table/callee grants incl. Mail; settings audit before-masking; matrix coverage-gate definer door; verified free on main 6da8fde5 and in this registry 2026-12-28; sorts after 9999998 and before 999999 in lexicographic order; mirror db/sql/99999984_wave0_definer_grants_settings_mask.sql byte-identical) Renumbered 9999999 -> 99999984 2026-12-28 (review surgical fix): 9999999 keeper is another carrier/main (one number, one owner); 99999984 verified free on main 2cbcc43baa7a, in this registry and in known open carriers #4521-#4550; mirror byte-identical. |
| 12930 | settings_credential_rotation_record | #4535 SET-05 tail: settings_credential_rotations records a rotated credential so the settings health door subtracts it from the unmasked-credential rotate list while the append-only audit row stays untouched; a later unmasked row for the same key reopens it; mirror db/sql/12930_settings_credential_rotation_record.sql byte-identical |
| 12524 | trust_conditional | #4051 |
| 99980 | trust_settings_registry_guard | #4051 (registry declarations for the four trust.* keys seeded by 12524; 12524 replays before 9639 in lexical order; renumbered from 9990 on union with main dca61f9696b6, 9990 is site_health_weights_registry_guard in merged #2476; 99980 verified free on main and in team-15 status claims 2026-12-21, sorts after 9639 and before the 9998 definer patch, defines no function, policy or table) |
| 999731 | arch46_excel_signed_default | #4051 (renumbered from 99996 on union with main 2026-12-23, 99996 keeper is state_kind_colours in merged #3923 and 99990 is claimed by #4080, 99973 then verified free in main, this carrier and this registry; ARCH46-26: signed Excel template identity mandatory by default; patches excel_security_cfg() defaults in place and moves a stored exact-old-default pair, other keys untouched; renumbered from 99995 on union with main dca61f9696b6, 99995 is pmo_financial_hub_data_reset_guard in open #987; 99996 verified free on main and in team-15 status claims 2026-12-21, sorts after 10920/9976 and the 9998 definer patch, before 9999 catalogue-only) Renumbered from 99985 on 2026-12-23: 99985 keeper is security_completion in #4375 (collision among open carriers); 99973 verified free on main and among carriers active since 2026-12-22. Renumbered from 99973 to 999731 on 2026-12-25 (item 33): 99973 keeper is pmo_settings_digest_doors on main; 999731 verified free on main, in the main registry and among carriers active since 2026-12-23; sorts after 10920/9976 and before the 9998 definer-door patch in lexicographic order. |
| 999843 | trust_seal_vault | #4051 package 39: screen-passphrase seal vault (scrypt-wrapped random seal key in trust_activation_secrets), legacy v1 secrets re-sealed v2 after unlock, FILE_ENC_KEY no longer required to boot; sorts after 99980 trust registry guard; 999843 verified free in this registry 2026-12-27 |
| 99999986 | seal_vault_job_pause | ARC-06 #4051: durable_job_release pauses a claimed job with a visible reason while the seal vault is locked, without burning an attempt; 9999997 verified free in this registry and the #4051/#4414/#4521 trees 2026-12-28 (9999990 #4521, 9999995 #4414, 9999998 #4525); mirror db/sql/99999986_seal_vault_job_pause.sql byte-identical Renumbered 9999997 -> 99999986 2026-12-28 (review surgical fix): 9999997 keeper is another carrier/main (one number, one owner); 99999986 verified free on main 2cbcc43baa7a, in this registry and in known open carriers #4521-#4550; mirror byte-identical. |
| 99999989 | trust_kek_provider | ARC-06 decision 806 envelope KEK provider setting (local-file 0400 default, docker-secret, systemd-credential, vault-transit); mirror db/sql/99999989_trust_kek_provider.sql byte-identical; verified free among known open carriers 2026-12-29 |
| 99999991 | catalogue_tables | Wave 1A client 3 (ARC-03: cat_ui_feature/cat_ops_limit/cat_enum_item/cat_reset_table/cat_setting_key + engine_step registry, migration-only writers, jsonb readers, cat_reset_missing coverage; sorts after 9999998 and before 999999_register_effects_outbox/99999/9999_site_health_card in lexicographic order; mirror db/sql/99999991_catalogue_tables.sql byte-identical) |
| 99999992 | rls_closure_arc08 | Wave 1A client 3 (ARC-08: rls_closure_sweep enables+forces RLS on every app-readable public table relkind r/p outside the grant-closed allow-list, owner/signed-in read policy when none exists, re-run from app_grants.sql; mirror db/sql/99999992_rls_closure_arc08.sql byte-identical) |
| 99999993 | definer_owner_arc19 | Wave 1A client 3 (ARC-19: definer_owner_sweep moves superuser-owned SECURITY DEFINER functions to sham_definer, identity doors to sham_identity_owner, revokes PUBLIC execute on the 3 named trigger functions, re-run from app_grants.sql; mirror db/sql/99999993_definer_owner_arc19.sql byte-identical) |
| 999642 | arc_worker_queues_cache | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12920 on the union with main 2cbcc43baa7a: 12920 replays before the doors it binds on a fresh database; 999642 sorts after them and before the 9997/9998 sweeps. |
| 999643 | arc_standby_replication | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12921 on the union with main 2cbcc43baa7a: 12921 replays before the doors it binds on a fresh database; 999643 sorts after them and before the 9997/9998 sweeps. |
| 999644 | arc_retention_partition | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12922 on the union with main 2cbcc43baa7a: 12922 replays before the doors it binds on a fresh database; 999644 sorts after them and before the 9997/9998 sweeps. |
| 999645 | arc_siem_export | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12923 on the union with main 2cbcc43baa7a: 12923 replays before the doors it binds on a fresh database; 999645 sorts after them and before the 9997/9998 sweeps. |
| 999646 | arc_privacy_dsar | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12924 on the union with main 2cbcc43baa7a: 12924 replays before the doors it binds on a fresh database; 999646 sorts after them and before the 9997/9998 sweeps. |
| 999647 | arc_stepup_registry | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12925 on the union with main 2cbcc43baa7a: 12925 replays before the doors it binds on a fresh database; 999647 sorts after them and before the 9997/9998 sweeps. |
| 999648 | arc_perf_census | ARC 1E (12920-12926 allocated to this carrier; verified free on main tree and among carrier trees, no search API)  Renumbered from 12926 on the union with main 2cbcc43baa7a: 12926 replays before the doors it binds on a fresh database; 999648 sorts after them and before the 9997/9998 sweeps. |
| 12733 | orphan_settings_wired | items 334+335; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 12735 | automation_expansion | items 332+340 register/warehouse domain emitters on the one outbox, inert until 12734 queue_enqueue lands; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346; sorts after 12734 |
| 9999992 | entity_registry | items 337+338 deduplicated against 9999991 (one polymorphic registry/entity_ref_valid/orphan report); verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 9999997 | attachment_records_unified | PR11 #4531 item 339: one attachment_records store for the 9 owner patterns (backfill + sync trigger + per-pattern views + register door + retention sweep); verified free 2026-12-28 on main 7391012dc86d tree and in this registry; mirror db/sql/9999997_attachment_records_unified.sql byte-identical |
| 99999982 | trigger_function_dedup | PR6 #4526 items 332+340 closure: census of main db/sql in numeric order (329 live trigger functions, 1 exact-body redundant pair; 5 exact-body duplicate pairs among all live functions) merged to one owner each with caller rewrite and duplicate drop, function_dedup_report + exact_duplicate_functions census; verified free 2026-12-28 on main 7391012dc86d tree and in this registry (9999996 #4530, 9999997 #4531); mirror db/sql/99999982_trigger_function_dedup.sql byte-identical Renumbered 9999998 -> 9999990 on 2026-12-28: 9999998 keeper is workspace_external_name in #4525 (one number, one owner); 9999990 verified free on main 7391012dc86d tree, in this registry and among the 11 engines PRs #4521-#4531. Renumbered 9999990 -> 99999982 2026-12-28 (review surgical fix): 9999990 keeper is another carrier/main (one number, one owner); 99999982 verified free on main 2cbcc43baa7a, in this registry and in known open carriers #4521-#4550; mirror byte-identical. |
| 12844 | wh_shortage_pr | AUTO-14 batch 1C in carrier #4526: wh_shortage_to_pr(date) net site need + reorder - on hand - open PR/PO, grouped preferred supplier + region, one procurement draft per group with order_lines and dedupe key, split at max_value_per_draft; warehouse.auto_pr OFF, daily material_replenishment job seeded active; posted receipt with PO opens one invoice draft with match result, mismatch notifies finance role + warehouse.invoice_mismatch event; mirror db/sql/12844_wh_shortage_pr.sql byte-identical |
| 99999983 | rls_fk_closure | PR10 #4530 items 337+338: FORCE RLS + policy on every public table, fixed FK for unambiguous typed *_id (NOT VALID then validate-if-clean), table/column classification registries; verified free 2026-12-28 on main 7391012dc86d tree and in this registry; mirror db/sql/99999983_rls_fk_closure.sql byte-identical Renumbered 9999999 -> 99999983 2026-12-28 (review surgical fix): 9999999 keeper is another carrier/main (one number, one owner); 99999983 verified free on main 2cbcc43baa7a, in this registry and in known open carriers #4521-#4550; mirror byte-identical. |
| 99999987 | settings_changed_single_owner | item 327 settings_changed one trigger owner incl DELETE/scoped layers; renumbered from 12731 on 2026-12-28 because 12731 sorts before 4297 which redefines automation_settings_changed_emit/trg, so a fresh database failed at 99950 with an ambiguous emit call in CI; 99999987 sorts after 99994/99950; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 99999988 | settings_labels_backfill | item 327/335 label_ar/label_en backfill; renumbered from 12732 on 2026-12-28 with 99999987 because 12732 sorts before 9639 creates settings_registry, making the backfill a fresh-database no-op; verified free 2026-12-28 on main 7391012dc86d tree, in this registry, in open-PR branch/title search over 2489 open PRs and code search; engines-11pr batch, items 326-346 |
| 202612301320 | governance_tailoring | feat/governance-tailoring-unification (locked specification 2026-12-30): governance_scope_policies org/portfolio/program/project hierarchy, governance_effective_config + resolve_change_authority doors, legacy governance.project_board_* keys enforced; allocated by merge-gates allocator (one above 97031_onprem_pull_updater), verified free on main 01797658 tree and in this registry 2026-12-30; sorts after 9643/9690/9692/12340 and before 9795; mirror db/sql/97032_governance_tailoring.sql byte-identical |
| 202612301321 | governance_tailoring_guard | feat/governance-tailoring-unification guard: v_governance_decisions_unified (steering_* sole source for the 12623-mirrored nine, three outside tables origin_kind-tagged), steering_project_board_link off-mode enforcement, tier/submit/silent-approval triggers; one above 99999989_trust_kek_provider, verified free on main 01797658 tree and in this registry 2026-12-30; sorts after 99950/999695 and before 9999999_orphan_settings_wired; mirror db/sql/202612301321_governance_tailoring_guard.sql byte-identical |
| 97033 | multi_methodology_agile | feat/multi-methodology-agile (stacked on feat/governance-tailoring-unification, locked specification): projects.delivery_methodology/agile_board_config/handover_mode, governance_scope_policies.default_methodology + methodology_config hierarchy, agile_sprints/agile_releases/agile_work_items/agile_work_item_events/project_methodology_roles FORCE RLS, methodology.* settings registry; one above 97032 governance allocation, verified free on the stacked head and in this registry; mirror db/sql/97033_multi_methodology_agile.sql byte-identical |
| 99999994 | multi_methodology_agile_guard | feat/multi-methodology-agile guard: agile overdue items join due_date_escalation_scan (task_due), methodology absence coverage over absence_delegation_tick state, methodology.* registry guard; one above 99999993_definer_owner_arc19, avoiding 99999991-99999993; mirror db/sql/99999994_multi_methodology_agile_guard.sql byte-identical |
| 202612301322 | multi_methodology_governance_doors | feat/multi-methodology-agile stamp guard: re-applies methodology-extended governance doors after governance stamps 202612301320/321 (legacy applies before stamps); mirror db/sql/202612301322_multi_methodology_governance_doors.sql byte-identical |
| 202612302015 | methodology_linkage_automation | feat/all-methodologies-ceremonies-ai client 3 linkage/automation: Connect ceremony links + human-confirmed outputs converting to decisions/risks/CCB change requests/owner+due tasks, PAC/DLP/FAC handover_batches + custody_transfers to O&M, WIP/aging/sprint/gate/handover notification scan on the one automation_event_outbox, live methodology-aware report with zero double-count rollup; mirror db/sql/202612302015_methodology_linkage_automation.sql byte-identical |
| 202612302100 | all_methodologies_ceremonies_db_api | feat/all-methodologies-ceremonies-ai DB/API axis: Scrum DoR/DoD enforced at Ready/Done, Sprint Goal on activation, carryover counted with origin sprint, capacity warn/block, velocity average; Kanban WIP on every configured column incl. backlog, classes of service (expedite bypass, fixed-date due, per-class SLA), lead/cycle percentiles, throughput, aging WIP, cumulative-flow bands from events; Hybrid one project_id two tracks, bidirectional same-project agile_work_items links to pmo_wbs_nodes/task_instances (one live item per link), weighted auto-rollup with zero double counting; renamed from legacy 97034 to a YYYYMMDDHHMM timestamp (ARC-05: a new legacy number sorts before the last main migration); verified free on main d1288624 tree and in this registry 2026-12-30; timestamp phase sorts after 202612302015_methodology_linkage_automation; mirror db/sql/202612302100_all_methodologies_ceremonies_db_api.sql byte-identical |
| 202612302101 | all_methodologies_ceremonies_guard | feat/all-methodologies-ceremonies-ai guard: methodology.* registry re-declaration with 202612302100 consumers, least-privilege EXECUTE re-assert for the 202612302100 doors, definer read grants for the hybrid rollup joins; renamed from legacy 99999995 to a YYYYMMDDHHMM timestamp (ARC-05); timestamp phase sorts after 202612302100_all_methodologies_ceremonies_db_api, verified free on main d1288624 tree and in this registry 2026-12-30; mirror db/sql/202612302101_all_methodologies_ceremonies_guard.sql byte-identical |
| 202612311200 | first_install_equals_upgrade | CORE-03/ARC-05: converges a first install and an upgrade (function bodies, foreign keys, QR asset check, polymorphic guards, policy roles, registry schemas, application role rights); mirror db/sql/202612311200_first_install_equals_upgrade.sql byte-identical |
