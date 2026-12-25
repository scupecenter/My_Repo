# Documentation index


**Current state (2026-12-25 15:13 EET):** `main` is `79504871c8c3` (descriptive-files refresh `b2f253419f38` on top of `69ec9ff328cd`, followed by neutral issue-tracker wording in `pmis/HANDOVER.md`) after merge #4303 (Jira single carrier, merged 2026-12-25 14:12:53 EET), preceded the same day by #4405 (governance roles seed, merged 12:47:49 EET) and #4441 (main quality-gates repair). Since the 2026-12-24 17:32 EET snapshot, merged pull requests also include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`) and #4272 (ERP union). The agreed ledger total is 173 with 0 dropped (Master decisions 588-591): items 150-156 are the governed AI actions system carried by open #4442; items 157-161 are the five review gap fixes in their own carriers (#4413, #4440, #4408, #4417 and merge preparation), audit PASS is confirmed for 0 of the 5; items 162-169 are executed and uploaded in open carriers #4444-#4452 (gap items 164-169 implemented and uploaded, unmerged) (change-control loop #4444/#4447, project founding/orchestration chain #4450/#4451, payment milestone linked to contract/PO/IPC #4451/#4452, meeting actions to tasks and the handover chain #4449/#4446, and critical NCR/Snag to Corrective Work Order to QA_ASSURANCE escalation #4445/#4448), with duplicate carriers resolved by folding unique diffs into the survivor and closing only on 100% no-loss proof; items 170-173 are recorded in the canonical Master record under decisions 588-591 and are not claimed merged, green or operationally accepted here. Decisions recorded 2026-12-25 14:47 EET: migration numbers 999993 and 999994 stay with #2836 (grid_power/optical_fiber forward fixes), so #4449 renumbered its migration, SQL mirror and reservation to 999996 (head `4cf1adb1cdc7`, open and unmerged) and #4452 renumbered its migration, SQL mirror and reservation to 999997 (head `92585241fb3f`, open and unmerged); items explicitly declared DEFERRED in the Master remain deferred to their stage, neither dropped nor reserved; merging continues one carrier at a time in the recorded sequence, on exact-head 8/8 required checks and audit PASS; #4428 (`enforce_admins` activation, items 15/28) runs only after `main` is proven green (0 failure, 0 pending), followed by protection read-back and direct-push refusal proof; and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. `main` head checks measured live on 2026-12-25: 19 runs reported so far = 2 success, 2 failure, 2 skipped, 13 pending; the failures so far are Knip + jscpd + Spectral (shrink-only ratchet gate) and Structurizr/C4 model and drift check, so `main` is red and is not declared green; the open repair carrier is #4453, with no baseline raised and no gate weakened. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`. Other open carriers include #4440 (capability registry, head `196de9f50fe1`), #4439 (register fold 45/45 and Settings doors, head `ad396c6c5394`), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater, head `0f7e6038d0f7`), #4404 (Project Board), #4425 (automation engine priority and Cross-Control), #4429 (six-digit migration numbers), #4443 (CI sharding) and #2836 (generic grid_power/optical_fiber registers). #3103 is closed and not merged. Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`, https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk. The canonical Master record remains the source of truth for item ownership and status.
The product is an Asset Lifecycle Management (ALM) platform combining PMO governance, PMIS delivery, Site Hub, and operations and maintenance across the full telecom asset lifecycle. Every document folder of the project and what it holds. Start with the first three rows if you are new.

| Read | What it is |
|---|---|
| [`../../README.md`](../../README.md) | What the product is, features, how to run it. |
| [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md) | The system map: components, layers, data model, diagrams, counts. |
| [`../HANDOVER.md`](../HANDOVER.md) | Current state and the reading order for implementers. |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Every change, newest first. The record of what exists. |
| [`STATUS.md`](STATUS.md) | One row per tracked item: status (Done, In progress, Missing) and the pull requests carrying it. |

## Folders

| Folder | Holds | Audience |
|---|---|---|
| [`adr/`](adr/) | Architecture decision records, 0001 to 0018. A project rule changes only through an ADR. | Developers, owner |
| [`spec/`](spec/) | Business rules, task catalogue, user stories, owner answers, technical decisions. | Developers, analysts |
| [`specs/`](specs/) and [`plans/specs/`](plans/specs/) | Focused specs of single features. | Developers |
| [`plans/`](plans/) | Plans and designs by date, with the owner decisions behind each. | Developers, owner |
| [`reference/`](reference/) | The relations map between registers and tables, the rebuild decisions, the blueprint and the user manual (HTML). | Developers, analysts |
| [`ops/`](ops/README.md) | Operations notes: deploy, update, migration recovery, backups, settings per feature. | Operators |
| [`customer/`](customer/README.md) | Guides for the customer (Arabic and English): overview, architecture, admin guide, training. | Customer staff, IT |
| [`test-plans/`](test-plans/) | Test plan and user acceptance plan. | Testers |
| [`walkthrough/`](walkthrough/) | Screenshots that prove features on the real stack. | Reviewers |
| [`changelog-fragments/`](changelog-fragments/) | One fragment per change, Arabic; `tools/assemble-changelog.mjs` prints them into the changelog. | Developers |
| [`archive/`](archive/) | Finished material kept for the record, not maintained: the database gaps note of 2026-10-26 (`db-gaps.md`) and the document drafts workbook (`document-drafts-stages-4-10.xlsx`), and the status lines of open pull requests not yet in main (`status-lines-from-open-prs-2026-12-04.md`). Nothing reads these files; the system (database, migrations, contract) is the reference. | Developers, reviewers |

## Where a new document goes

| It is | Put it in |
|---|---|
| A business rule, user story, owner answer or the task catalogue that stays true | `spec/` |
| The spec of one feature or change | `specs/` (`plans/specs/` holds the earlier ones; add no new files there) |
| A dated plan, design or review with the decisions behind it | `plans/` (UI review notes in `plans/ui-review/`) |
| A decision about structure or a project rule | `adr/` |
| A note for operators (deploy, backup, settings per feature) | `ops/` |
| An Arabic changelog entry waiting to be assembled | `changelog-fragments/` (read by `tools/assemble-changelog.mjs`, never archived) |
| Something finished that must be kept | `archive/` |

Outside this folder:

- API contract: [`../contracts/openapi.yaml`](../contracts/openapi.yaml). Every path, field and error code. Lint with the Redocly config next to it (`redocly.yaml`); render it with any OpenAPI viewer. The web types come from it (`npm run gen:api` in `pmis/apps/web`).
- Database: [`../db/README.md`](../db/README.md) (how migrations work) and [`../db/erd.md`](../db/erd.md) (entity diagrams).
- Operations: [`../infra/README.md`](../infra/README.md) (CI and security checks), [`../infra/RUNBOOK.md`](../infra/RUNBOOK.md) (file protection, backups, restore), [`../infra/restore-drill.md`](../infra/restore-drill.md), [`../tools/install/README.md`](../tools/install/README.md).
- Tests of database security: [`../tests/db-security/README.md`](../tests/db-security/README.md).
- Contributing and security reports: [`../../CONTRIBUTING.md`](../../CONTRIBUTING.md), [`../../SECURITY.md`](../../SECURITY.md).

## Keeping the docs current

Every pull request updates the documents it touches (see ADR 0018). After each batch of merges the maintainer checks that these stay true: the counts in `ARCHITECTURE.md` section 8, the status lines of `HANDOVER.md`, the feature list in the root `README.md`, and the ADR list above.

## Status lines in plans, specs and ADRs

Plan, spec and ADR files are historical records: they keep the agreed detail, not the current state. The dated status snapshot lines that once stood at their heads were re-checked for the artifacts they name against main on 2026-12-18 and archived verbatim in [`archive/status-snapshots-2026-12-18.md`](archive/status-snapshots-2026-12-18.md). Do not add a new dated snapshot line: the code, the tests and [`../HANDOVER.md`](../HANDOVER.md) are the current truth, and the doc-snapshot gate in CI fails if a dated snapshot line returns outside `archive/`.
