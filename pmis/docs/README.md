# Documentation index

The product is the on-premise Telecom Asset Lifecycle Management (ALM) Platform. Its hierarchy is Steering Committee, Portfolio Management, direct projects or optional Programs, PMO & Governance, Project Delivery (PMIS), Asset Handover & Custody, and Operations & Maintenance (O&M), with Decommission / Refresh proposals returning from O&M to Portfolio Management and the Steering Committee. Shared Data Platform and Shared Intelligence sit beneath every layer. Every document folder of the project and what it holds. Start with the first three rows if you are new.

| Read | What it is |
|---|---|
| [`../../README.md`](../../README.md) | What the product is, features, how to run it. |
| [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md) | The system map: components, layers, data model and diagrams. |
| [`../HANDOVER.md`](../HANDOVER.md) | Implementation guidance and the reading order for implementers. |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Every change, newest first. The record of what exists. |
| [`STATUS.md`](STATUS.md) | One row per tracked item: status (Done, In progress, Missing). |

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

Every pull request updates the documents it touches (see ADR 0018). After each batch of merges the maintainer checks that these stay true: the architecture description in `ARCHITECTURE.md`, the feature list in the root `README.md`, and the ADR list above.

Generated architecture files are not hand-edited in pull requests. On every push to `main`, the `architecture-diagrams` workflow regenerates the merged-system and full-system diagrams and the relations-map foreign-key appendix from the code and migrations on `main`, verifies OpenAPI route and generated-client parity, regenerates the web API types from the contract, and commits only when a generated file changed. The OpenAPI contract itself remains contract-first source, not a generated file: an endpoint or field is added there before the code that uses it.

## Status lines in plans, specs and ADRs

Plan, spec and ADR files are historical records: they keep the agreed detail, not the current state. The dated status snapshot lines that once stood at their heads were re-checked for the artifacts they name against main on 2026-12-18 and archived verbatim in [`archive/status-snapshots-2026-12-18.md`](archive/status-snapshots-2026-12-18.md). Do not add a new dated snapshot line: the code, the tests and [`../HANDOVER.md`](../HANDOVER.md) are the current truth, and the doc-snapshot gate in CI fails if a dated snapshot line returns outside `archive/`.
