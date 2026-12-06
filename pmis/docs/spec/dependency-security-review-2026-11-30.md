# Dependency exception review, 2026-11-30

Reviewed main ce83ba22 against current lockfiles, npm audits, GitHub advisories and open Dependabot PRs.

| Advisory | Current main resolution | Status | Action |
| --- | --- | --- | --- |
| GHSA-mrhx-c7xc-m3w5, zod <4.6.6 | API and web 4.6.7 | Already fixed, API upgrade #256 merged | Retire stale ignore entry; lock regression floor 4.6.6 |
| GHSA-ggr8-5vv4-36mx, deepmerge-ts <8 | API 8.0.2 via override, Prisma 6.19.3 | Already fixed by existing override | Retire stale ignore entry; floor 8.0.0. Prisma 7 not needed for this advisory |
| GHSA-g3hv-75wg-m249, minimatch >=7,<11.0.1 | API and web development lint-tool subtree affected | Current moderate advisory, not one of the old ignores | API open #693 already covers it; web-only draft #1353 updates typescript-eslint to 8.74.0/minimatch 11.0.9 |

The 2026-12-13 date was a review reminder in a comment, not an enforced expiration. No scheduled code or workflow parses that date. This does not promise the repository is free of all vulnerabilities: advisories and dependency graphs change.

Prisma schema validation and client generation succeed with the current 6.19.3 CLI and deepmerge-ts override. Live npm audit on main: seven moderate chain entries per app, zero high/critical; those seven entries correspond to one minimatch advisory through the lint toolchain. Web draft #1353 audit: zero findings. These are npm-audit results, not a fresh Grype scan.

Checkov is report-only: `.github/workflows/security.yml` runs with `--soft-fail` and labels its IaC job accordingly. Findings do not fail that command. No Checkov or workflow changes in this review.

## Repeat checks

- `node pmis/tools/check-security-dependency-floors.cjs` checks all locked copies, including nested entries.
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
