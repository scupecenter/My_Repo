# Documentation index


**Current state (2026-12-26 02:00 EET):** `main` is `ec45bf60f835` before this descriptive-files refresh. The product name is Sham ALM — Asset Lifecycle Management (ALM); the repository description and topics already carry ALM. The ledger total is 186 = executed and uploaded 186 + remaining Coding 0, with 0 dropped and nothing deferred or awaiting a decision (Master decision 613, read back difference/duplication/loss 0/0/0). The intended open carriers for the newest scope are 11 only: 8 O&M (#4464, #4466, #4481, #4472, #4463, #4462, #4482, #4476), 1 ALM rename (#4483) and 2 Programs (#4487 core/security, #4484 dashboard/Portfolio/escalation); all are open, unmerged and blocked awaiting exact-head checks — uploaded is not merged, green or operationally accepted. Duplicate carriers were folded into these survivors and closed with zero-loss proof, including Programs duplicate #4486 folded into #4487. The dynamic O&M positions and `om.*` settings keys are implemented in code inside #4466 and #4463, not documentation only. Wave 1 merges include #4442, #4456 and #4455; #4417 remains open. `main` is not proven green: at this read its 13 head checks are 4 success, 3 failure (Merge gate (exact-head, ancestors, migrations, hot files), Structurizr/C4 model and drift check, Knip + jscpd + Spectral (shrink-only ratchet gate)), 4 pending and 2 skipped. Branch protection measured live: exactly the 8 required checks, `strict=false`, `enforce_admins=false`; #4428 activates `enforce_admins` only after `main` is proven 0 failure and 0 pending, with read-back and direct-push refusal proof; #3497 merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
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
