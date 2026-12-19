# Plan note for PR #1937: N-135 Knowledge Base / SOP wiki (migrations 2730-2732)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1937-n-135-knowledge-base-sop-wiki-migrations.md`.

## Steps
1. Review the changed code listed in the spec note (29 runtime file(s), 8 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 2730_kb_core.sql, 2731_kb_setting.sql, 2732_kb_nav_search.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
