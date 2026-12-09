# PROP-GITHUB-REGION-SETTINGS: Settings page for GitHub repositories and their region

Stacked on FT-14 (#3102, migration 4263). No security change.

## What it does
A System Admin page in Settings > Alerts > GitHub lists the linked repositories and lets the admin add one, change its region (`github_repos.region_id`), turn it on or off, or delete it.

## Rules
- Same gates as 4263: `github_repo_save` stays an admin and region-checked door with the same owner.
- Migration 9397 redefines `github_repo_save` only. On an existing repo the webhook secret may be left empty: the stored secret is kept byte for byte. A new repo still requires a secret (error 4263 unchanged).
- The audit row gains `secret_rotated` (true or false). The secret is never returned or logged.
- Non-admin gets 403.

## Not added
No new table, RLS, role, permission key or grant.

## Tests
`apps/api/test/github.test.ts` (9397 case: new repo without secret refused, keep-secret edit, rotation, viewer 403, mirror equality) and `githubRepos.test.tsx`.
