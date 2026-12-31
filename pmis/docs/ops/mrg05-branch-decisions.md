# MRG-05 branch decisions (1F)

Every branch named in MRG-05 has a recorded decision. Ported code lands
in migrations 202612311200/202612311201/202612311202 (renumbered on the union with main 431b9d42a7dd; 999651 is centralization_inventory_project_isolation on main, not part of this carrier); absorbed branches need no port and no branch
is deleted without the owner's word.

| Branch | Decision | Evidence |
|---|---|---|
| feat/programs-core 91c76749821c | PORTED (202612311200) | 14 program_* / portfolio_program_rollup functions and ProgramsController absent from main and from #4487/#4484 (999770/999760 steering scope only). Adapted: membership only in pmo_programme_projects, no projects.program_id, no programs table. |
| ah71b/gecol-hlc-link-parity 889b98750a55 | PORTED (202612311201) | gecol_* / hlc_pr_links_copy functions and gecol_pr_links table absent from main; ex-4176/4178/4179 combined, API route PUT /registers/gecol/records/:id/purchase-requests wired in p4c. |
| feat/om6-metrics-reports-999742 | PORTED metrics half (202612311202) | om_metrics_* / om_metric_snapshots absent from main and #4463; the operations half (999741) is absorbed renamed in #4463 (999724 om_ops_*). |
| feat/om7-fac-retention-costs-999743 | ABSORBED + ported metrics | FAC/cost/retention symbols in #4482 (999737); metrics symbols ported in 202612311202; om_fault_* renamed om_ops_ticket_* in #4463. |
| feat/om7-fac-retention-warranty-999737 | ABSORBED | All 9 symbols present in #4482 999737. |
| feat/om7-fac-spare-reconciliation-999726 | ABSORBED (is #4482 head) | Branch head 28fae16 is literally the #4482 head; om_custody_transfers is created by the custody carrier #4466. |
| feat/om8-workspace-readiness-999744 | ABSORBED + ported metrics | Workspace/readiness in #4476 (999744/999746); FAC in #4482; metrics ported in 202612311202. |
| feat/om8-om-workspace-mobile-qr-999727 | ABSORBED (is #4476 head) | Branch head 18ea291 is literally the #4476 head; all 35 symbols present there. |
| feat/om-batch-handover-999733 | ABSORBED renamed in #4481 | batch_handover_* renamed om_handover_* / handover_*_om in 999722+12821; routes /om/handover/batches* in #4481. No second handover engine. |
| feat/support-center-99968 | ABSORBED renamed in main | support_centre_* / support_break_glass_* in main 9704 with routes /support-centre/* and /support-access/break-glass; updater half in main 97031. |
| feat/onprem-updater-99967 | ABSORBED renamed in main | updater_state/updater_record/updater_events_consume in main 97031; host claim/report routes POST /updater/claim and /updater/report in main (updater_host_claim name itself absent, behaviour present). |

Tests: programs-core, gecol-link-parity and om-metrics-rules tests are
ported with the code. Typecheck was not run in the sandbox (no
node_modules); CI is the gate.
