# Security policy

## Reporting a vulnerability

Do not open a public issue for a security problem.

Use GitHub private vulnerability reporting: on the repository page open **Security**, then **Report a vulnerability**. If that button is not shown, contact the repository owner directly through GitHub and ask for a private channel before you share any detail.

On an installed system without a GitHub account, report it privately instead through a support case in Settings > Data > Sales readiness at critical severity, or to the vendor support email configured on your installation (shown in the system footer when one is set). Do not post the detail publicly, and never include a password, token or one-time code in the report.

Please include what you found, the steps to reproduce it, and the version (the contract version in `sham/contracts/openapi.yaml` and the newest migration number).

## What to expect

The repository owner reads every report and keeps it private until a fix is merged.

## Supported versions

Only the latest commit on `main` is supported. Older checkouts, forks and deployments are not patched; update to the latest `main` before reporting a vulnerability.

## Scope

In scope: the API (`sham/apps/api`), the web app (`sham/apps/web`), the database migrations and functions (`sham/apps/api/prisma/migrations`, `sham/db`), the installer and infrastructure scripts (`sham/tools`, `sham/infra`).

Out of scope: findings that need a stolen or shared account, physical access to a server, or a change to the deployment that the runbook does not describe.

## For contributors

- Never commit a secret, a real person's data, or a real server address. Test data is synthetic.
- The secret scan (`gitleaks`), the code scan (`semgrep`), the dependency scan (`grype`) and the infrastructure scan (`checkov`) run on every pull request.
- Security changes (permissions, grants, defaults) are never part of an unrelated change. They go in their own pull request with a CHANGELOG entry.
