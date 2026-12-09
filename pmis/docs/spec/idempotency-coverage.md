# Idempotency-Key: which operations take it (SUP-51 rollout list)

Read from the code of the branch of #1365 (the store itself is in `docs/spec/idempotency-store.md`). An operation takes an `Idempotency-Key` when it calls `IdempotencyService.run(userId, operation, key, body, fn)`. The key is optional for the caller; with a key, a replay inside 24 hours returns the first answer, the same key with another body is 422 `key_reused`.

## Rule used for the list
An operation takes the key when a repeat would do the same work twice and the work is large or hard to undo: a bulk change, an import or a file upload that creates records, an export job, or a publish of a rule or weight set.

## Takes the key today (23 operations)
| Area | Operation | Where |
|---|---|---|
| Assignments | `bulk-assign`, `bulk-update`, `bulk-end` | assignments/assignments.service.ts |
| Tasks | `tasks.reassign` | reassignment/reassignment.service.ts |
| Approvals | `bulkApprovals` | workflow/approvals.service.ts |
| Imports | `uploadImportBatch`, `decideImportBatch:<id>` | templates/templates.controller.ts |
| Imports | `importCompanyTemplate`, `bulkCompanyOnboarding` | contractors/company-onboarding.controller.ts |
| Imports | `importDailyPlan`, `importHolidays` | daily-plan, calendar controllers |
| Uploads | `submitSnag`, `uploadSnagPhoto`, `uploadStructureProposal` | qc/snags.controller.ts, registers/register-columns.controller.ts |
| Exports | `startMasterExport`, `startZipExport`, `startMediaExport`, `exportAuditLog`, `exportSecurityLog` | exports, documents, media, logs services |
| Registers | `createRegisterRecord` | registers/registers.controller.ts |
| Sites | `decideSiteDraft` (site creation from a draft, L2 decision) | sites/site-drafts.controller.ts |
| Publish | `publishWeightSet`, `publishSlaRuleSet` | dashboard/weights.service.ts, sla/sla.service.ts |

## Not covered, for the owner to review
About 470 mutating routes exist in total. Register create and site creation from a draft now take the key (listed above). No separate bulk accept door is left without it: assignments, `/approvals/bulk`, onboarding-bulk and import-batch decisions already take it. The ones that fit the rule and do not take the key yet are the invoice and advance creates and the user invitation create. Each is a small change (the same `run` wrapper) but changes what a double click returns, so it is listed here and not changed.

## Checked against
Branch `feat/idempotency-in-database` as seen at its commit 2e5826570. The PR head 4e04ad80e was not visible when this list was made; re-run `git grep "idem.run("` there before merging.
