# Dependency exception review, 2026-11-30

Reviewed main ce83ba22 against current lockfiles, npm audits, GitHub advisories and open Dependabot PRs.

| Advisory | Current main resolution | Status | Action |
| --- | --- | --- | --- |
| GHSA-mrhx-c7xc-m3w5, zod <4.6.6 | API and web 4.6.7 | Already fixed, API upgrade #256 merged | Retire stale ignore entry; lock regression floor 4.6.6 |
| GHSA-ggr8-5vv4-36mx, deepmerge-ts <8 | API 8.0.2, Prisma 7.10.1 | Already fixed | Retire stale ignore entry; floor 8.0.0. Prisma 7 not needed for this advisory |
| GHSA-g3hv-75wg-m249, minimatch >=7,<11.0.1 | Rechecked 2026-12-16: API minimatch 11.0.11 and web 11.0.10 (nested 5.1.9 copies are outside the affected range) | Fixed on main, not one of the old ignores | No action |

The 2026-12-13 date was a review reminder in a comment, not an enforced expiration. No scheduled code or workflow parses that date. This does not promise the repository is free of all vulnerabilities: advisories and dependency graphs change.

Rechecked against main on 2026-12-16: Prisma 7.10.1, zod 4.6.7 in both lockfiles and deepmerge-ts 8.0.2 in the API lockfile, so both floors pass. The floor check runs in the Security workflow (Dependencies job).

Checkov is report-only: `.github/workflows/security.yml` runs with `--soft-fail` and labels its IaC job accordingly. Findings do not fail that command. No Checkov or workflow changes in this review.

## Repeat checks

- `node pmis/tools/check-security-dependency-floors.cjs` checks all locked copies, including nested entries; the Security workflow runs it in the Dependencies job.
- Run `npm ci --ignore-scripts` and `npm audit` in each app for current registry advisories.
- Run Prisma schema validation/client generation with a local validation URL, without connecting to production.
- CI Grype should run without the retired ignores before merge. No actual Grype run was completed locally.

## Sources

- https://github.com/advisories/GHSA-mrhx-c7xc-m3w5
- https://github.com/advisories/GHSA-ggr8-5vv4-36mx
- https://github.com/RebeccaStevens/deepmerge-ts/releases/tag/v8.0.0
- https://github.com/advisories/GHSA-g3hv-75wg-m249
- https://github.com/scupecenter/My_Repo/pull/256
- https://github.com/scupecenter/My_Repo/pull/253
- https://github.com/scupecenter/My_Repo/pull/693
- https://github.com/scupecenter/My_Repo/pull/1353
