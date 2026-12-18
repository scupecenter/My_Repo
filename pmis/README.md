# pmis: the application

This folder holds the whole application: one Enterprise Project Management (EPM) telecom product whose portfolio (PMO) governance layer sits over its project execution (PMIS) layer, sharing identity, data, settings, and services. The product overview is in the root [`README.md`](../README.md) and the system map in [`ARCHITECTURE.md`](../ARCHITECTURE.md). The Arabic note [`README_AR.md`](README_AR.md) gives a short project note in Arabic.

## Folders

| Folder | Holds |
|---|---|
| `apps/api` | NestJS API, Prisma schema and migrations ([`README`](apps/api/README.md)) |
| `apps/web` | React web app ([`README`](apps/web/README.md)) |
| `contracts` | The OpenAPI contract of record |
| `db` | SQL mirrors of the migrations, grants, seed data, entity diagrams ([`README`](db/README.md)) |
| `design` | Design tokens, prototype, print forms |
| `docs` | All documents ([`index`](docs/README.md)) |
| `infra` | CI notes, backup scripts, runbook |
| `tools` | Installer, capacity sizer, import tools, checks |
| `tests` | Database security test cases ([`README`](tests/db-security/README.md)) |

## Read first

1. [`HANDOVER.md`](HANDOVER.md): current state and reading order.
2. [`../CONTRIBUTING.md`](../CONTRIBUTING.md) and [`docs/adr/0018-delivery-process.md`](docs/adr/0018-delivery-process.md): binding rules, with the owner decisions in [`docs/spec/owner-answers-2026-11-04.md`](docs/spec/owner-answers-2026-11-04.md).
3. [`docs/adr`](docs/adr): decisions behind the architecture.
4. [`CHANGELOG.md`](CHANGELOG.md): what was built, newest first.

## Run it

Requirements: Node.js 24 (the one version CI, the installer, the Docker images and `engines` all pin; see `.nvmrc`) and PostgreSQL 16. The commands for the API tests and the web app (typecheck, lint, tests, build, end-to-end) are in the root README and in [`infra/README.md`](infra/README.md). Scripted server install: [`tools/install/README.md`](tools/install/README.md).

## API documentation

The contract is [`contracts/openapi.yaml`](contracts/openapi.yaml): paths, schemas, error codes and, in its Versions list, the history of every contract change. Check it with the Redocly lint used in CI (`contracts/redocly.yaml`). After a change, regenerate the web types with `npm run gen:api` in `apps/web`.
