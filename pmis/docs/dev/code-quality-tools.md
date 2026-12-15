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
