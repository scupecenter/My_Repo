# Security tab in the periodic repository check

The periodic repository check (open pull requests, CI states, conflicts) also reads the Security tab of the repository. This page says what is read, what is reported and what is never done. Nothing here changes the code, the CI, a repository setting or a permission.

## What is read

Three alert lists, read only:

1. Dependabot alerts (open): package, severity, direct or transitive, runtime or development, the app it is in (`apps/api` or `apps/web`).
2. Code scanning alerts (open): rule, severity, file and line.
3. Secret scanning alerts (open): secret type and the file. The value of a secret is never copied into a report, a log or a pull request.

## When and how often

On every periodic check, with the same cadence as the pull request and CI read. The reads use the git and API access the check already has. No scheduled workflow is added: it would need permission scopes that are not granted. Where the API read limit is tight, the Security tab is read last and skipped for that round rather than retried.

## What is reported

- Only what is new since the last check: an alert that was not in the previous read. Alerts already reported are not repeated.
- A new alert is reported with its list, severity, package or rule, and where it is. A fix is proposed in the same message.
- An alert that closes by itself (the package was updated) is noted once.
- A failed read (no access, rate limit) is reported once as a gap in coverage, never as "no alerts".

## What is never done

- No alert is dismissed, snoozed or closed without a fix.
- No repository setting is changed (secret scanning, push protection, Dependabot, branch rules): those stay with the owner, see `repo-settings.md`.
- No permission scope is widened and no workflow is added to read alerts.

## Fixing

- A development-only transitive package alert is fixed by a lockfile-only update, one small pull request per app, no code change. It merges like any pull request, after the 8 checks pass.
- A real code scanning alert is fixed in code with a test. A false positive is explained in the pull request and dismissed by the owner, not by the check.
- A secret alert means the secret is rotated first, then removed. The rotation is the owner's.

## First read (2026-12-01)

Two Dependabot alerts (a development-only transitive package in `apps/web` and in `apps/api`, moderate) and eight Code scanning alerts were open when the Security tab was first added to the check. The classification of the eight and the secret scanning read are tracked by the security owner, not in this page.
