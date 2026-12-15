# Code quality tools

Four review tools beside the dependency graph (`dependency-graph.md`): the
graph shows how modules relate; these show what is dead, duplicated,
inconsistent or risky inside them.

- **Knip** — unused files, exports, types and dependencies (API and web).
- **jscpd** — copy-pasted clones across the API and web source trees; a clone
  is two owners for one rule, so the fix is one shared owner, not two edits.
- **Spectral** — the OpenAPI contract (`pmis/contracts/openapi.yaml`):
  route and operation consistency for every consumer of the contract.
- **SonarQube Community** — bugs, vulnerabilities, code smells, complexity
  and duplication, run weekly and on manual dispatch as a temporary server
  inside the CI job, with no account and no stored secret. A temporary
  server has no history, so it reports the whole tree each time and is a
  measurement, not a merge gate.

Configuration, versions and the ratchet plan live in
`pmis/tools/quality/README.md`. CI is `.github/workflows/quality-tools.yml`;
each run publishes the counts on the run page and uploads the full reports
as artifacts. Findings are classified before any fix: a true finding is
fixed in its owning carrier or recorded as a numbered item; a false finding
is fixed in the tool configuration (entry points, ignores) with the reason
written next to it. Baselines only shrink.

## jscpd exclusions and wave 1 (TOOLS4-FIND-20261215-02)

- `**/mocks/**` is ignored: the web mock handlers are test doubles that
  deliberately mirror API responses and each other (14 of the 262 clones
  measured 2026-12-15); unifying them with product code would couple the
  test doubles to the implementation they stand in for. Generated code,
  `dist`, `node_modules`, tests/specs and the generated
  `pmis/apps/web/src/api/schema.d.ts` were already ignored for the same
  reason. Every other clone is a true finding: one shared owner, no
  exclusion.
- Wave 1 unified the largest true family first: the seven persisted
  ai-design48 surface services now extend one
  `Design48SurfaceService` base (`surface.service.ts`) and keep only
  their constants and dispatch; the inbound receiver's duplicated
  authentication (JSON and file receivers) is one `authenticate` owner
  with the original check order and reject reasons; the login-page
  signed-in and public DTOs share one `LoginPageRenderFields` owner.
  Remaining clones stay numbered in the Master item and are unified
  family by family in their owning carriers; the baseline only shrinks.
