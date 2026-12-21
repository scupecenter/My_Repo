# Plan: the five admin features (2026-11-12)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The live tracking file for this round: what was implemented, what is under way, and what remains. Updated with every advance.
Last update: 2026-11-13 13:15 UTC (the maximum-flexibility and freeze-lifting decisions).

## The request
The owner requested (2026-11-12) five features for the admin:
1. Uploading data and approving it by the admin even if it is incomplete.
2. Editing any site data manually.
3. Deactivating a user, then permanently deleting them while their entries remain, with the possibility of re-adding them with the same data.
4. Editing the workflow and the dependencies between tasks and stages inside the system.
5. Inviting a new user by email, with their role and properties set at invitation.

## What existed before starting (check of 2026-11-12)
| Feature | What exists | What is missing |
|---|---|---|
| 1. Upload approval | Master and template upload, historical-load option, approving the whole batch or row by row | Approval requires an L2 holder, and a row without an actual date stays a draft and is not approved |
| 2. Site editing | Custom fields directly; identity, region, and scenario through a change request approved by L2 | No direct admin editing, and date override is in the contract only and not built |
| 3. User deletion | Deactivation, soft deletion, restoration | No permanent deletion, and the email and employee ID stay reserved |
| 4. Workflow | The tables and cycle guards in the database, and the paths in the contract | No API and no screen for editing tasks, predecessors, stages, and gates |
| 5. Invitations | The mail service (outbox) and creating a local account with a temporary password | No invitations at all |

## Owner decisions
1. (2026-11-12) An admin "Approve all as-is" button: it bypasses the L2 holder, with a reason and step-up verification, with audit; incomplete rows are approved and flagged "incomplete" and "admin override".
2. (2026-11-12) Direct admin editing of any field and any date with a reason, step-up verification, and an "admin override" badge; non-admins stay on the change request.
3. (2026-11-12) Permanent deletion frees the identifiers: the user row remains as a trace to which all entries are attributed, and the email, employee ID, and phone are freed to create a new account with them. This amends decision B14.
4. (2026-11-12) Build all five, each feature in a separate PR, including the workflow editor.
5. (2026-11-13) A security-scan gate before every commit: a full scan, reporting high and above, without sending telemetry to an external service.
6. (2026-11-13) Track progress in this file inside the repository.
7. (2026-11-13) Save achievement after each stage so work is not repeated when the usage limit is interrupted, and use lower-consumption clients without lowering quality.

## Allocation
| # | Feature | Branch | Migration | Changelog |
|---|---|---|---|---|
| 1 | Approve uploads as-is | `agent/admin-approve-uploads` | 0087 | 129 |
| 2 | Direct site editing and date override | `agent/admin-site-edit` | 0088 | 130 |
| 3 | Permanent deletion | `agent/user-permanent-delete` | 0089 | 131 |
| 4 | Workflow editor | `agent/workflow-editor` | 0090 | 132 |
| 5 | Email invitations | `agent/user-invitations` | 0091 | 133 |

## Status
| # | Status | PR | Notes |
|---|---|---|---|
| 1 | ✅ Merged | [#125](https://github.com/scupecenter/My_Repo/pull/125) | Admin "Approve all as-is" button, migration 0087, contract 0.15.9, 27 API tests, changelog 129. Missing: a web test for the button |
| 2 | ✅ Merged | [#127](https://github.com/scupecenter/My_Repo/pull/127) | "Edit (admin)" form for the site, "Edit date" with undo, override badges, 8 tests, changelog 130 |
| 3 | ✅ Merged | [#129](https://github.com/scupecenter/My_Repo/pull/129) | Migration 0089, the API, the contract, the screen with written confirmation, B14 amendment, changelog 131, 9 passing tests. There is no staff-registry table in the code yet, so no re-linking |
| 4 | ✅ Merged (core part) | [#128](https://github.com/scupecenter/My_Repo/pull/128) | Editing tasks, predecessors, stages, and gates, and publishing, migration 0090, contract 0.15.10, changelog 132. Remaining for a later PR: full structural editing (PUT), site migration and rollback, the migration screen |
| 5 | ✅ Merged | [#126](https://github.com/scupecenter/My_Repo/pull/126) | The contract, the API (12 tests), the invitation dialog, the invitations tab, and the acceptance page, changelog 133 |

### How to resume after any interruption
- Every branch is pushed to GitHub, and every PR carries a "Progress" list of what is done and what remains.
- The shared client instructions are saved in `docs/plans/2026-11-12-admin-features-agent-brief.md`, and the security-scan script in `tools/precommit-scan/scan.sh`.
- A new client reads the PR list and `git log` and completes only what is not ticked.

## Log
- 2026-11-12: gap check, owner decisions, launching five parallel clients in separate work folders.
- 2026-11-12: the clients stopped twice (a stop by the user, then the usage limit). Partial work remained in features 2 and 3.
- 2026-11-13: the security-scan gate stopped every commit, and the owner approved the scan setup. The two folders were scanned (no new findings), their partial work was saved, and the five clients were resumed.
- 2026-11-13: the clients stopped again. The work of the five branches was saved and pushed to GitHub (a clean scan for each branch), a mandatory save-and-resume protocol was adopted, and five new clients were launched to continue from the last point.
- 2026-11-13: draft PRs #125 to #129 were opened. The session server was restarted so the clients stopped, and they were resumed from their saved state without losing pushed work.

## Open
- The local grype database is 35 weeks old because updating it over the network is unavailable, so package-vulnerability results may be incomplete.
- Earlier findings in the scan (synthetic values in test files) deserve a gitleaks exception list in a separate PR.
- After merging the five PRs: expected conflicts in `owner-answers-2026-11-04.md`, `CHANGELOG.md`, and `openapi.yaml` are resolved at merge in order.

## Updates of 2026-11-13
- [#130](https://github.com/scupecenter/My_Repo/pull/130) merged: the full security scan is now on GitHub (gitleaks, semgrep, grype, and checkov), and locally a quick secrets scan in modified files only.
- The zod and deepmerge-ts vulnerabilities (High severity, already present in main) are a documented temporary exception in `.grype.yaml` until 2026-12-13, and their upgrade is in a separate PR after the five features.
- The environment has only two processors; after moving the scan to GitHub, the five work together.
- Feature 3 is ready to merge: [#129](https://github.com/scupecenter/My_Repo/pull/129).

## Resuming from anywhere (when the weekly limit stops work)
Everything needed is in the repository, and nothing depends on this session.
1. Clone the repository and run the agent tool from its folder:
   `git clone https://github.com/scupecenter/My_Repo && cd My_Repo`
2. Ask it: "Read `sham/docs/plans/2026-11-12-admin-features.md` and the instructions in `sham/docs/plans/2026-11-12-admin-features-agent-brief.md`, then complete the unmerged PRs".
3. For each unmerged feature: `git checkout <branch>` from the allocation table, then read the "Progress" list in the PR description and `git log`, and complete only what is not ticked.
4. Before every commit: `sham/tools/precommit-scan/quick.sh .` (secrets scan in modified files). The full scan runs on GitHub automatically.
5. Tests locally need PostgreSQL 16 (`sham/tools/dev-setup.sh`), and a separate test-database name for each worker (`TEST_DB_NAME=...`).
6. Merge order: the features in order of readiness, then this file ([#124](https://github.com/scupecenter/My_Repo/pull/124)) last. After each merge: `git merge origin/main` in the remaining branches and resolve conflicts (changelog, `owner-answers-2026-11-04.md`, `openapi.yaml`, then regenerate `schema.d.ts`).
7. Deferred after the five features: a PR upgrading zod to 4 and prisma to 7, and removing their exceptions from `.grype.yaml` (review before 2026-12-13).
- [#127](https://github.com/scupecenter/My_Repo/pull/127) (feature 2) and [#126](https://github.com/scupecenter/My_Repo/pull/126) (feature 5) merged. The contract version in main is now 0.15.8; the remaining two take 0.15.9 ([#125](https://github.com/scupecenter/My_Repo/pull/125)) and 0.15.10 ([#128](https://github.com/scupecenter/My_Repo/pull/128)).
- The two remaining clients stopped at the session limit in the middle of merging with main, and were resumed after it reset at 12:30 UTC. The weekly limit is 81% consumed until Saturday 18:00.

## Final status of the round (2026-11-13)
- The five features are merged into main: [#125](https://github.com/scupecenter/My_Repo/pull/125), [#127](https://github.com/scupecenter/My_Repo/pull/127), [#129](https://github.com/scupecenter/My_Repo/pull/129), [#126](https://github.com/scupecenter/My_Repo/pull/126), and [#128](https://github.com/scupecenter/My_Repo/pull/128), and the security scan on GitHub [#130](https://github.com/scupecenter/My_Repo/pull/130). All their branches were deleted.
- [#123](https://github.com/scupecenter/My_Repo/pull/123) (direct approval for historical loading, owner decision 2026-11-12) is kept because it does not conflict with feature 1. Its migrations are 0092 and 0093 and the contract is 0.15.11. **Merged 2026-11-13** (dfac1fb). The local copy was deleted; the remote branch `agent/keen-ritchie-vlq9tu` is deleted by the owner from the GitHub page because the agent has no permission to delete a branch created by another account.
- After merging [#123](https://github.com/scupecenter/My_Repo/pull/123) and this file, only main remains.

## Remaining (for the next round)
1. Workflow editor: now under way in phase 2 ([#131](https://github.com/scupecenter/My_Repo/pull/131)), with the B9 freeze lifted.
2. A web test for the "Approve all as-is" button.
3. Upgrading zod to 4 and prisma to 7, and removing their exceptions from `.grype.yaml` before 2026-12-13.
4. The staff registry does not exist in the code yet; when it is built it is linked to permanent deletion (re-linking the employee ID to the new account).

## Second round: workflow editor, phase 2 (started 2026-11-13)
**Owner request (2026-11-13):** adding a new task inside an existing stage between the pre-existing tasks (example: a new work task within civil works), with options for linking its dependencies and its cascading sequence and editing it freely.

| Item | Content |
|---|---|
| A | Inserting a task in a stage: name in Arabic and English, position, "counts toward the milestone", predecessors, and successor tasks. An "insert between" option: the new task is added to the predecessors of the successor tasks, and the old direct link is removed if the admin requests it (cascading re-linking), with a preview of the affected chain before saving and cycle rejection. A B8 warning when the milestone may be delayed, and the choice between applying it to new sites only or to open sites too |
| B | Editing dependencies freely: adding or deleting any link, reordering tasks, and a cascading display for each stage that is clickable and editable |
| C | The rest of phase 1: structural editing of the draft version (PUT), previewing site migration, executing it and rolling it back, and its screens |

- Branch: `agent/workflow-editor-2`, migration 0094, changelog 136, contract 0.15.12 (because [#123](https://github.com/scupecenter/My_Repo/pull/123) takes 0092, 0093, 134, 135, and 0.15.11).
- **Owner decisions (2026-11-13):** (1) Maximum flexibility: the admin edits from settings any task, milestone, gate, and stage — adding, editing, deactivating, and ordering — moves tasks between stages, and edits every link and gate condition. (2) The pilot is considered complete and the B9 structural freeze is lifted, so it blocks no edit by default. Deactivation instead of permanent deletion remains, as do the reason, audit, step-up verification, and written confirmation at publishing.
- Item C therefore became **mandatory** at the same priority as A and B.
- **Owner decision (2026-11-13): full coverage.** No creation, linking, deletion, or editing option is left outside settings. The pre-merge checklist:
  - Stages: create, rename, order, deactivate, delete.
  - Tasks: create in any stage and position, rename, order, move between stages, "counts toward the milestone", deactivate, reactivate, delete, add to open sites.
  - Milestones: create, rename, order, specify what closes them, calculation in project status, deactivate, delete.
  - Gates: create, rename, edit conditions and SLA, order, deactivate, delete.
  - Links: add and delete any predecessor or successor, "insert between" with re-linking and preview, cycle detection, an editable cascading display.
  - Versions: a draft from the published version, edit, cancel the draft, publish with written confirmation, migration preview, migrate sites individually and in bulk, rollback.
- **Deletion rule:** permanent deletion of any element not yet used by site data; an element used in site tasks, the log, or indicators is deactivated instead of deleted, and the screen explains the reason.
- Phase 2 PR: [#131](https://github.com/scupecenter/My_Repo/pull/131). Changelog 136 (because [#123](https://github.com/scupecenter/My_Repo/pull/123) took 134 and 135).
- Resuming: read the "Progress" list in this branch's PR and `git log`, and complete what is not ticked.

## Phase 3: register column management (owner request 2026-11-13)
- Inside each register in "Registers and records": a "Manage columns" button for the admin, and the same options from settings.
- Adding a column (Arabic and English label, type, required, linked list, section, order, appearance in lists, templates, and export).
- Editing and renaming a column, and editing its list values. Changing the type only if no record carries a value for it.
- Deleting a column: permanent deletion if no record carries a value for it, otherwise deactivation with the reason explained, and reactivation is possible. Core columns the system depends on are renamed only.
- Renaming the register itself, and renaming lists and their values.
- Branch agent/register-columns-admin, migration 0095, contract 0.15.13, CHANGELOG 137.
- Status: in progress.

## Request status (update 2026-11-13)
| Request | Subject | Status |
|---|---|---|
| [#123](https://github.com/scupecenter/My_Repo/pull/123) | Direct approval for historical loading and register tables | Merged |
| [#131](https://github.com/scupecenter/My_Repo/pull/131) | Workflow editor, phase 2 | Merged 2026-11-14 (4e4aa39), and its branch was deleted |
| [#132](https://github.com/scupecenter/My_Repo/pull/132) | Register column management, phase 3 | Draft, stopped until the quota renews |
| [#124](https://github.com/scupecenter/My_Repo/pull/124) | This progress file | Merged last |

To resume from anywhere: read this file and the "Resuming from anywhere" section above, then open each open request and read the "## Progress" list in its description.

### If work stops because of the weekly quota (renews Saturday 18:00)
1. A summary of the client instructions is saved in `sham/docs/plans/2026-11-12-admin-features-agent-brief.md`.
2. Workflow editor (phase 2): branch `agent/workflow-editor-2`, request [#131](https://github.com/scupecenter/My_Repo/pull/131); the next step is written in the "## Progress" list in its description.
3. Register columns (phase 3): branch `agent/register-columns-admin`; numbers 0095, 137, and 0.15.13; the flexibility rules are in the phase 3 section above, including:
   - Type-conversion preview: conversion is allowed if all values convert, and prevented with the failing values shown.
   - Required: it may be enabled on an existing column, and incomplete records are flagged, not blocked.
   - Sections: add, rename, and order, and delete an empty section.
   - Protected columns: renamed only.
4. After resuming: merge origin/main into the branch, then continue from the Progress list, and push after each step.

## Update 2026-11-14
- [#131](https://github.com/scupecenter/My_Repo/pull/131) is ready to merge. Two gaps to be completed in a later request:
  1. Specifying the task that closes the milestone (`is_milestone_task`) is not editable yet.
  2. Date-related gate conditions have not been added yet; only the condition types accepted by the migration 0090 validator are accepted.
- [#132](https://github.com/scupecenter/My_Repo/pull/132) register columns:
  - Done and pushed (cf71647): migration 0095, containing new columns in register_fields, the sections table, management functions, register renaming, and audit recording.
  - Next step: re-apply the migration on a clean database and review the protected-column count; the protection rule was relaxed after the first application protected 226 columns, and they have not been recounted yet.
  - Then the counterpart version in db/sql, contract 0.15.13, the service and API, the screen and translation, the tests, owner-answers-2026-11-04.md, and CHANGELOG 137.
  - Two tests fail (Q512 for the finance advance, and invitation acceptance 409) even on the empty commit matching main; that is, the problem is probably in main itself, and is date-related. They are checked on main first.

## Phase 4 (owner request 2026-11-14): documents, generation, and grids
The full proposal and implementation plan: `sham/docs/plans/2026-11-14-documents-grids-proposal.md`.

## Update 2026-11-14 (evening): the working clients
- Owner decision: the cheapest clients in the largest number, and the security scan on GitHub only (no local scan before committing).
| Branch | Task | Status |
|---|---|---|
| `agent/fix-date-tests` | Fixing the date tests in main | In progress |
| `agent/register-columns-admin` ([#132](https://github.com/scupecenter/My_Repo/pull/132)) | Register columns, data types, and flexible upload | In progress |
| `agent/grid-ui` | The unified grid for sites and registers | In progress |
| `agent/wf-gaps` | The two workflow-editor gaps | In progress |
| `agent/docs-hub` | Documents section (grid, multi-site search, place settings) | In progress |
- Next after the documents section: the automatic generation engine (`/generated-forms`).
- Each task reserves its numbers (migration, CHANGELOG, contract) after 0095, 137, and 0.15.13 reserved for #132, and states them in its request description.

## Update 2026-11-14 (16:20 UTC): the five clients stopped
The owner stopped the clients. Everything not yet pushed was saved and pushed:
- `agent/fix-date-tests` (2612483): editing the Q84 holidays test only, unverified. Remaining: the invitations test and the Q512 test, and running the tests.
- `agent/grid-ui` (de417d8): the unified grid, 7 files (TableKit, tablePrefs, Sites, Register, styles, and translation), unverified. Remaining: the tests, opening the request, and CHANGELOG.
- `agent/register-columns-admin` ([#132](https://github.com/scupecenter/My_Repo/pull/132), a269e10): the database gates with protected-column reduction. Remaining: the contract, API, screen, and tests.
- `agent/wf-gaps` and `agent/docs-hub`: no edit had started in either.
To resume: restart a client for each branch and ask it to start from the last commit and from this section.

## Owner request 2026-11-14: locking and unlocking the workflow from the editor screen itself
- What exists: the structural-edit lock (B9) in Settings > Rules, with an "Unlock" button only; and the API also supports setting the lock period. Per-site sequence locks exist (in bulk from Site Master, on the site page, and at its creation).
- What is missing: there is no lock/unlock option inside the workflow-editing screen (Settings > Workflow).
- What is required (added to branch `agent/wf-gaps`): a "Workflow lock" panel at the top of the editor screen, containing the structural lock (lock and unlock, with a reason and step-up verification), a shortcut to lock or unlock sites, and disabling structural actions with the reason stated during the lock.
- Note: date-type gate conditions (`date_field`) exist in the editor; the client verifies they work fully.

## Owner request 2026-11-14: three-column workflow editor (approved)
The owner approved its design instead of the single grid, in Settings > Workflow:
1. **Milestones column** in order: add, rename (Arabic and English), drag to reorder, deactivate, delete by the rule (permanent if unused, otherwise deactivation with the reason).
2. **Tasks column of the selected milestone** in order: drag up and down, drag to another milestone in the first column to move them, add between any two tasks, rename, copy, deactivate, delete; parallel tasks grouped with a side line; a mark on the task (or tasks) that closes the milestone.
3. **Gate column** following the milestone: add, rename, conditions (tasks, permits, dates with a working-day offset), the deadline, deactivate, delete.
4. **Details panel** on clicking a task or gate: "comes after" (even from another milestone), "runs in parallel with", "closes the milestone", "counts toward the milestone", the deadline, documents, owners.
5. **At the top**: the lock/unlock panel (the structural lock and the site-lock shortcut), draft status, "preview impact then publish", cycle detection.
6. A secondary "Show all tasks as a grid" button for bulk editing (for example the deadline of several tasks).
7. On phone: the columns are sequential by tapping, with a back button.
- Implemented in branch `agent/wf-gaps` with the closing task and date conditions, on the current API, with new gates added only when needed.

## Update 2026-11-14 (night)
- The feature build plan after the advanced research: `sham/docs/plans/2026-11-14-features-build-plan.md` (F1 to F12, a request per item, first things first).
- Open requests: [#132](https://github.com/scupecenter/My_Repo/pull/132) register columns, [#133](https://github.com/scupecenter/My_Repo/pull/133) documents section, [#134](https://github.com/scupecenter/My_Repo/pull/134) three-column workflow editor, [#135](https://github.com/scupecenter/My_Repo/pull/135) unified grid (ready for review), and the date-test fix (branch `agent/fix-date-tests`).
- Working rule: no new plan item starts until one of the open requests is ready, to avoid work piling up.

## Phase 5 (owner request 2026-11-15): Site Master, the Master, SLA and weight in the editor, and dropdown lists

The plan: `2026-11-15-site360-sla-weight-plan.md` (F14 to F18, with a table of the fixed CHANGELOG and contract numbers for each request).

## Status (update 2026-11-15, evening)

Merged into main: #132, #133, #134, #135, #136, #137, #138, #139.

| Request | Branch | Status |
|---|---|---|
| [#144](https://github.com/scupecenter/My_Repo/pull/144) F19 settings tabs | agent/f19-settings-tabs | Ready, awaiting CI |
| [#143](https://github.com/scupecenter/My_Repo/pull/143) F17 dropdown lists DDL | agent/f17-dropdown-lists | Ready, awaiting CI |
| [#142](https://github.com/scupecenter/My_Repo/pull/142) F16 registers and lock | agent/f16-registers-grid | Needs main merged |
| [#140](https://github.com/scupecenter/My_Repo/pull/140) F14 SLA and weight | agent/f14-sla-weight | Needs main merged and the migration renumbered to 0109/0110 |
| [#141](https://github.com/scupecenter/My_Repo/pull/141) F15 Site Master | agent/f15-site360 | In progress: calculated Project Status columns (0107), contractor filter, column control, toolbar |
| F20 dashboard | agent/f20-dashboard | In progress (0108, contract 0.15.24, CHANGELOG 150) |
| Fixing the flaky templates-streams test | agent/fix-templates-streams-test | In progress |

To resume from anywhere: read `2026-11-15-site360-sla-weight-plan.md` (the plan, the migration-number table, the settings-location rule), then the "## Progress" list in each request description. All committed work is pushed; in-progress branches may carry local edits not yet committed.

## Next-session guide (saved 2026-11-15 before the weekly limit ran out)

Update 2026-11-15, evening: #143, #146, and #142 merged (main checks green on 908dc03, and the branch and tree were deleted). [#140](https://github.com/scupecenter/My_Repo/pull/140) is ready on 7f9dce0: main was merged into it, and operationId was added to its five operations. In [#141](https://github.com/scupecenter/My_Repo/pull/141) items 4 and 5 and CHANGELOG 146 (be3ab20) were completed, and remaining in it are: the request description, merging main after #140, and moving DateMin and DateMax to the calculation settings. Main was merged into [#145](https://github.com/scupecenter/My_Repo/pull/145) (2f87c4d), and seven of ten counters remain with empty values (null, listed in pending_kpis). The next merge order: #140, then #141, then #145, then #124.

Later update 2026-11-15: #140 merged (main on 29031ec, and the branch and tree were deleted). Main was merged into #141 (6fa4daf), its description was updated, it was marked ready, and its checks are running. Owner decisions: (1) the seven remaining counters in #145 are implemented before merging it: vehicle_ready, advances_open_after_close, dismantle_pending, as_built_submitted, time_in_state_p85, stale_tasks, and on_air_vs_target, together with counting sites per the Site Master list. (2) The gate-readiness value was confirmed: the previous stage date after its approval.
Next step in the next session: if #141 checks succeed, give it to the owner. Then complete the seven counters in #145 inside the tree /home/agent/wt/f20-dashboard, merge main into it after #141, and give it to the owner. Then merge main into #124 and give it to the owner last.
Status 21:55: the interface tests in #141 (6fa4daf) hang without end, in CI and locally. Two cheap clients are now working in parallel: the first investigates the cause of the hang in #141 and fixes it, and the second implements the seven counters in #145 (migration 0113 if needed). Both prepare the files and ask main to commit after checking.
Update 2026-11-16, morning: the #141 hang was fixed, then it merged (main on 46b31b9, checks green, and the branch and tree were deleted). #145 is ready on 8fd55d8, its eight checks are green, and it has no conflict:
- Contract 0.15.29 (was 0.15.27), migration 0113, and the dashboard tab is the twelfth in settings.
- The counters read register_records under row security instead of fa_latest, because the function is restricted to the pmis_definer role.
- The Site Master site count covers CW, TE, and O&M only, because the other lists have no data display.
After merging #145: only #124 remains; merge main into it and give it to the owner.
Update 2026-11-16 (05:35): #145 merged (main on 5fb9052, and the branch and tree were deleted). Main was merged into #124. No open request remains other than #124.
Later follow-ups: the dates-and-alerts engine reads the new SLA fields (F14), moving DateMin and DateMax to the calculation settings (F15), data displays for the remaining lists in Site Master, and updating the navigation text in owner-answers-2026-11-04.md.

The old log (before the update): merged up to #144. Open, in the proposed merge order:
1. [#143](https://github.com/scupecenter/My_Repo/pull/143) F17 DDL: complete, awaiting CI on dc89347.
2. [#146](https://github.com/scupecenter/My_Repo/pull/146) fixing the flaky templates-streams test: complete, awaiting CI.
3. [#142](https://github.com/scupecenter/My_Repo/pull/142) F16 registers and lock (migration 0103): almost complete; needs main merged, then CI.
4. [#140](https://github.com/scupecenter/My_Repo/pull/140) F14 SLA and weight: needs main merged and migrations 0099/0100 renumbered to 0109/0110 (0099 was taken by #139). Remaining: the dates-and-alerts engine reads the new fields (a later request).
5. [#141](https://github.com/scupecenter/My_Repo/pull/141) F15 Site Master: remaining are the AH, AI, AL, and BX formulas and the gate-readiness columns (taken from the GSDN_Site_Master.xlsx formulas, migration 0111), column control, the toolbar, and moving the "Site Master columns" screen to the unified Site360 tab after #144.
6. [#145](https://github.com/scupecenter/My_Repo/pull/145) F20 dashboard (0108, contract 0.15.24, CHANGELOG 150): the new counters and tests remain; the default colour thresholds need owner confirmation.

Working method: for each request, merge origin/main (no rebase), resolve conflicts by keeping both sides, run gen:api and typecheck, then quick.sh, then touch the marker, then commit. Give the owner the ready request one by one after green CI and verification after each merge, and delete the branch.
Migration numbers: from the log table in `2026-11-15-site360-sla-weight-plan.md` (the next free one is 0111).
