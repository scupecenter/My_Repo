# Documentation index

Every document folder of the project and what it holds. Start with the first three rows if you are new.

| Read | What it is |
|---|---|
| [`../../README.md`](../../README.md) | What the product is, features, how to run it. |
| [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md) | The system map: components, layers, data model, diagrams, counts. |
| [`../HANDOVER.md`](../HANDOVER.md) | Current state and the reading order for implementers. |
| [`../CLAUDE.md`](../CLAUDE.md) | The binding project rules and owner decisions. |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Every change, newest first (Arabic). The record of what exists. |

## Folders

| Folder | Holds | Audience |
|---|---|---|
| [`adr/`](adr/) | Architecture decision records, 0001 to 0018. A rule in `CLAUDE.md` changes only through an ADR. | Developers, owner |
| [`spec/`](spec/) | Business rules, task catalogue, user stories, owner answers, technical decisions. | Developers, analysts |
| [`specs/`](specs/) and [`plans/specs/`](plans/specs/) | Focused specs of single features. | Developers |
| [`plans/`](plans/) | Plans and designs by date, with the owner decisions behind each. | Developers, owner |
| [`reference/`](reference/) | The relations map between registers and tables, the rebuild decisions, the blueprint and the user manual (HTML). | Developers, analysts |
| [`ops/`](ops/README.md) | Operations notes: deploy, update, migration recovery, backups, settings per feature. | Operators |
| [`customer/`](customer/README.md) | Guides for the customer (Arabic and English): overview, architecture, admin guide, training. | Customer staff, IT |
| [`handover/`](handover/) | Open gaps in the database model (a dated note of 2026-10-26, historical). | Developers |
| [`test-plans/`](test-plans/) | Test plan and user acceptance plan. | Testers |
| [`walkthrough/`](walkthrough/) | Screenshots that prove features on the real stack. | Reviewers |
| [`review/`](review/) | Review material (document drafts). | Reviewers |

Outside this folder:

- API contract: [`../contracts/openapi.yaml`](../contracts/openapi.yaml). Every path, field and error code. Lint with the Redocly config next to it (`redocly.yaml`); render it with any OpenAPI viewer. The web types come from it (`npm run gen:api` in `pmis/apps/web`).
- Generated reference: [`generated/erd.md`](generated/erd.md) (every table and relation), [`generated/api.md`](generated/api.md) and [`generated/api.html`](generated/api.html) (every API operation). Rebuild with `python3 tools/docs/gen-docs.py`; CI fails when they are out of date.
- Database: [`../db/README.md`](../db/README.md) (how migrations work) and [`../db/erd.md`](../db/erd.md) (entity diagrams).
- Operations: [`../infra/README.md`](../infra/README.md) (CI and security checks), [`../infra/RUNBOOK.md`](../infra/RUNBOOK.md) (file protection, backups, restore), [`../infra/restore-drill.md`](../infra/restore-drill.md), [`../tools/install/README.md`](../tools/install/README.md).
- Tests of database security: [`../tests/db-security/README.md`](../tests/db-security/README.md).
- Contributing and security reports: [`../../CONTRIBUTING.md`](../../CONTRIBUTING.md), [`../../SECURITY.md`](../../SECURITY.md).

## Keeping the docs current

Every pull request updates the documents it touches (see ADR 0018). After each batch of merges the maintainer checks that these stay true: the counts in `ARCHITECTURE.md` section 8, the status lines of `HANDOVER.md`, the feature list in the root `README.md`, and the ADR list above.
