# Repository settings (paste-ready)

These settings live on GitHub, not in the code. The owner applies them in the repository settings. Nothing here changes the code or the CI.

## 1. About box (the gear next to "About")

- Description: `Telecom Site Delivery Workspace — an on-prem Enterprise Project Management (EPM) platform combining PMO governance and PMIS project execution for telecom delivery.`
- Website: leave empty.
- Topics: `arabic-rtl`, `nestjs`, `pmis`, `pmo`, `portfolio-management`, `postgresql`, `prisma`, `react`, `telecom`, `typescript`.

## 2. Branch protection for `main` (Settings > Branches > Add branch protection rule, pattern `main`)

- Require a pull request before merging, with 0 required approving reviews: agents merge from the same account as the owner, so a required approval would block the merge queue.
- Require status checks to pass; do not require the branch to be up to date (`strict: false`). The 9 checks are:
  OpenAPI contract lint, Installer scripts (syntax and shellcheck), API (typecheck, lint, build, tests on PostgreSQL 16), SAST (semgrep), Dependencies (grype), Web (typecheck, lint, unit tests, build, Playwright e2e), IaC (checkov, report only), Secrets (gitleaks), RLS coverage.
- Require conversation resolution before merging.
- Do not allow force pushes. Do not allow deletions.
- "Do not allow bypassing" is on (`enforce_admins: true`): the protection applies to administrators too.

## 3. Security (Settings > Code security)

- Private vulnerability reporting: enable (SECURITY.md points to it).
- Secret scanning: enable. Push protection: enable.
- Dependabot alerts: enable. Dependabot security updates: enable. Version updates come from `.github/dependabot.yml`.

Verified live on 2026-12-20 through the API: the description, topics and branch protection above are the current settings; secret scanning, push protection and Dependabot security updates are enabled.

Historical state found on 2026-11-27 through the API: the branch is not protected; secret scanning, push protection and Dependabot security updates are off; the repository has no description or topics; there was no license file (this PR adds one).

## 4. Labels (Issues > Labels)

`priority/high`, `priority/medium`, `priority/low`, `area/api`, `area/web`, `area/database`, `area/infra`, `area/docs`, `area/security`.

## 5. Tags and releases

A tag marks a version that was deployed: `v<contract version>-<date>`, for example `v0.15.193-2026-11-27`. Tags are created by the owner, never by CI. No tag is deleted or moved.

## 6. Visibility (optional note)

The repository is public today and stays public for now, because colleagues work on it. If the owner decides later to make it private:
Settings > General > scroll to the bottom > Danger Zone > Change visibility > Make private > confirm by typing the repository name.
Check first that every collaborator who needs access is added (Settings > Collaborators). Some features, such as branch protection, may need a paid plan on private repositories.
