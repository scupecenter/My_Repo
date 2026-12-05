# AH-68: refresh the drive copy after pushed work

Status: built in this PR (documentation only, no migration, no contract change).

## Agreed requirement
After work is complete locally and pushed, or when work stops with nothing new, the cloud drive copy of the repository is updated so it mirrors the latest pushed state.

## Decisions
- Copy form: one full `git bundle` of all branches and history, one copy on the owner's private drive folder (no sharing), one isolated copy kept by the assistant. Never more than one in each place.
- Refresh: every 12 hours, and earlier when work is pushed.
- Gate: upload only after the owner's permission and zero-error verification that everything is built and pushed.
- No secrets in the copy (check before every upload).
- The rule is a procedure, not a product feature, so it is a runbook: `docs/ops/repo-backup-copy.md`, linked from `docs/ops/README.md`. No code, setting, permission key or migration.

## Not built here
The upload itself. It needs the owner's drive account and permission, and is done by the assistant, not by the repository.
