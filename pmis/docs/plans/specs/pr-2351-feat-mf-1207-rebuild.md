# PR 2351: feat(reports): send the company score text to company contacts (m166, migration 1113)

Status: built in this draft PR (branch `feat/mf-1207-rebuild`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- docs only

Migrations touched: 0.

## Commits
- Strip carried base migrations and feature content (carried by #1840 + #2799 migrations 1871/4121-4124; close-candidate)
- Revert "Personal API tokens: read-only tokens on chosen scopes with an end date"
- Revert "Hide the security settings pages from view-only roles with a per-role allow-list"
- Revert "rls-allowlist: api_tokens entry for the 0890 table (guard coverage)"
- Dashboard pipeline: animated flow style (defaults unchanged)
- Make the upload-policy test retry once on a version race
- Fix two code-scanning alerts (settings gear label, doc script integrity)
- rls-allowlist: api_tokens entry for the 0890 table (guard coverage)
- Add a row-level security coverage guard to CI
- Hide the security settings pages from view-only roles with a per-role allow-list
- Personal API tokens: read-only tokens on chosen scopes with an end date
- Automatic snag from a failed result with a system actor

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
