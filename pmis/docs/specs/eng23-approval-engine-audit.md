# ENG-23 Approval flows: audit of current implementations (read only)

Status: audit only. No code, migration or behavior change in this PR (#3831, recut of the closed #1935 with docs carried from the closed #2299). The engine built from this audit is open PR #1948.
Migration: none in this PR. The ENG-23 engine in #1948 uses migration 3000 with mirror `db/sql/3000_approval_engine.sql` (same number and name, not N-1). No 3000-3029 range is reserved for ENG-23: 3010 is already used on main by `3010_dash_delay_perf`.

## Implementations found

| # | Area | Where (API / SQL) | Decision calls | Levels or stages | Notes |
|---|------|-------------------|----------------|------------------|-------|
| 1 | Workflow tasks | workflow/tasks.controller.ts, workflow.service.ts, approvals.service.ts; db/sql/014 wf_approve, wf_reject, wf_complete, task_level_actors | review, approve, reject, approvals/bulk | Fixed levels per task (task_instances.current_level, approval_levels from task definitions); reject goes one level back | The reference engine. Level rules edited in the Responsibility Matrix. |
| 2 | Register records | registers/registers.controller.ts; db/sql/018 reg_reject and the review and approve calls | records/:id review, approve, reject | approval_levels from register_definitions, per-kind override in 825 | Same level model as 1, separate functions. |
| 3 | Snags (QC) | qc/snags.controller.ts, snags.service.ts | snags/:id review, approve, reject | Review then approve | Separate status handling. |
| 4 | QC evidence | db/sql/055, 067 qc_decide_evidence | decide | Single decision | |
| 5 | Documents | db/sql/046 doc_record_reject | reject | Single decision | |
| 6 | Site drafts | sites/site-drafts.controller.ts; db/sql/069 site_draft_decide | decide | Single decision | |
| 7 | Moved-past-site | db/sql/135 mmp_approve_site | approve | Single decision | |
| 8 | Library form templates | library/library.controller.ts; db/sql/150 lib_form_template_approve | form-templates/:id/approve | Single decision | |
| 9 | Data reset | settings/data-reset.controller.ts; db/sql/145, 151, 153 admin_data_reset_approve | requests/:id/approve | Single decision, requested then approved | |
| 10 | Access requests | db/sql/873 access_request_decide | decide | Single decision | |
| 11 | Delay periods | dashboard/delay-periods.service.ts; db/sql/058 delay_period_decide | decide | Single decision | |
| 12 | Structure proposals | db/sql/559 admin_structure_proposal_decide | decide | proposed, approved, rejected | |
| 13 | Master import intake | master-import (import-intake/decide); db/sql/1629 intake_decide | decide | Single decision | |
| 14 | Template import batches | templates/import.service.ts; db/sql/036, 040, 050 imp_decide_batch and imp_decide_* (site, stream, register, draft); imp_admin_approve_* (086) | decide, admin approve | validated, in_review, in_approval, partially_approved, approved | Largest family. |
| 15 | Identity changes | db/sql/043, 057, 065 idm_decide_email_change, idm_decide_phone_change, idm_email_change_deciders | decide | Single decision | |
| 16 | Direct and historical approval | db/sql/091 hda_approve_task, 092 and 122 hda_approve_record, 086 aap_approve_task | approve | Bypass of levels for admins and historical loads | Must stay as defined. |
| 17 | Procurement guard | db/sql/062 hlc_approval_guard | trigger | Guard | |
| 18 | Profile change routes | me/me.controller.ts (email-change-requests and phone-change-requests :id/decide), same functions as row 15 | decide | Single decision | Second pass: same area as 15, not a separate system. |
| 19 | Notifications | db/sql/361 approval_digest_notify; notification_decisions table (db/sql/582) | digest | n/a | Second pass: reads approvals and writes none, so it is not an engine area. |

Web: Settings > Workflow > Approval levels (ApprovalLevels.tsx, read only), Approvals (approvals.service.ts feed), register and task detail screens.

## Open points for the owner of the work (to main)
1. The shared engine's new tables (stage definitions, decision log) and EXECUTE grants are in open PR #1948 (`approval_stage_defs`, `approval_decisions`); nothing is added here.
2. Rows 16 and 17 are bypass or guard paths. Plan: keep as is, route through the engine only for the audit trail.
3. Rows 18 and 19 had their second audit pass (see the table).

Nothing was run locally. CI is the gate.
