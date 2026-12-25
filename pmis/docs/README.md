# Documentation index


**Current state (2026-12-25):** `main` is `3c56e2ce451e` after merge #4441 (main quality-gates repair, merged on 16/16 checks including the required 8/8 on its exact head). Since the 2026-12-24 17:32 EET snapshot, merged pull requests include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`), #4272 (ERP union) and #4441. The agreed ledger total is 157 with 0 dropped (Master decisions 582-583): items 150-156 are the governed AI actions system (confirm-to-run and low-risk auto, kill switch off by default, execution only through the independent proposal executor) carried by open #4442; items 157-161 are the five review gap fixes (contractor portal isolation in #4413, capability-registry gate on every Ask door in #4440, server-decided mobile role in #4408, unique-diff fold and host link in #4417, and merge preparation), executed and uploaded in their own carriers with negative tests, not yet proven PASS. Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. `main` head checks measured live on 2026-12-25: 22 runs = 18 success, 0 failure, 1 skipped, 3 pending (Web, API and the mobile iOS build); `main` is not declared green until 0 failure and 0 pending are proven. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`; `enforce_admins=true` is enabled once only after `main` is proven green, then read back with direct-push refusal proven (items 15/28, carrier #4428). Open carriers include #4442 (governed AI actions), #4440 (capability registry), #4439 (register fold 45/45 and Settings doors), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater), #4404 (Project Board), #4405 (governance roles), #4425 (automation engine priority and Cross-Control), #4428 (enforce_admins activation) and #4429 (six-digit migration numbers). Merging continues one carrier at a time on exact-head 8/8 required checks and audit PASS, duplicates close only after the survivor merges and unique diffs are moved with 100% no-loss proof, and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
The product is an Enterprise Project Management (EPM) platform combining PMO governance and PMIS project execution for telecom delivery. Every document folder of the project and what it holds. Start with the first three rows if you are new.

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
