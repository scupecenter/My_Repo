# Code quality tools

Knip, jscpd and Spectral, pinned in `package.json` with a lockfile, run in CI
(`.github/workflows/quality-tools.yml`) on pull requests and pushes to `main`.
SonarQube Community runs in the same workflow on a weekly schedule and on
manual dispatch, as a temporary server inside the job (no account, no stored
secret); its measures and issue counts are uploaded as an artifact.

| Tool | What it finds | Config |
|---|---|---|
| Knip 6.56.0 | Unused files, exports, types and dependencies in the API and web trees | `pmis/tools/quality/knip.json` |
| jscpd 5.4.3 | Copy-pasted code clones across the API and web source trees | `.jscpd.json` at the repository root |
| Spectral 6.17.1 | OpenAPI contract and route consistency (`pmis/contracts/openapi.yaml`) | `.spectral.yaml` at the repository root |
| SonarQube Community | Bugs, vulnerabilities, code smells, complexity and duplication | `sonar-project.properties` at the repository root |
| Structurizr/C4 | Architecture model validity and drift from the recorded structure inventory | `pmis/docs/architecture/c4/workspace.dsl`, `pmis/tools/quality/structurizr/inventory.json` |

First measurement is advisory: findings are counted in the run summary and the
full reports are uploaded as the `code-quality-reports` artifact; the job
fails only when a tool crashes or a report is missing. Once the baseline is
recorded, tighten each tool to a shrink-only ratchet (Knip suppressions or
`--max-issues`, jscpd baseline/threshold, Spectral `--fail-severity warn`)
so new findings fail and fixed findings lower the baseline. Never raise a
baseline to make a run pass.

Run locally from this folder:

```bash
npm ci
npm run knip; npm run jscpd; npm run spectral; npm run summary; npm run check:c4
```

Spectral is the first ratchet closed: the contract reached 0 errors and
0 warnings on 2026-12-15 (TOOLS4-FIND-20261215-03), its script runs with
`--fail-severity warn` and the CI step fails on any new finding. Knip needs the API and web dependencies installed to
resolve imports, as CI does before running it.

Structurizr/C4 runs in the `structurizr-c4` CI job: the digest-pinned
Structurizr image validates `pmis/docs/architecture/c4/workspace.dsl` and
exports Mermaid and JSON as an artifact, then `npm run check:c4` fails on
any drift from `structurizr/inventory.json` or growth of a ratchet count.
See `pmis/docs/architecture/c4/README.md` for the update rules.

## Medium architecture gate (C4-20261215-10..19)

`check-medium-architecture.mjs` with `medium-architecture-baseline.json`
declares the one-engine-per-concern folders (AI/Ask interfaces over the AI
engine, engines-hub over engines/), the Report Center facade and its data
sources, and the central notification unit with its channel adapters. It
fails on an undeclared matching folder, a direct `fetch(` in a page beyond
the declared baseline, growing mocks, an undeclared settings file outside
`settings/`, a DashboardShare/Dashboard import cycle, a new duplicate
migration number, a mobile `.js` import without its `.ts` source, and a new
Prisma table/enum without its SQL `CREATE TABLE`/`CREATE TYPE`. Baselines
only shrink; declare a new folder in the same pull request that adds it.
