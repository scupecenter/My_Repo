# Plan note for PR #1807: AI field masking: prompts omit masked_fields_for(ai)

Extracted from the diff against `feat/m208-field-masking`. It adds no scope. Spec note: `specs/pr-1807-ai-field-masking-prompts-omit-masked-fie.md`.

## Steps
1. Review the changed code listed in the spec note (42 runtime file(s), 9 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m208-field-masking`).

## Rollback
Revert the PR. The migration 1661_ai_foundation.sql, 1662_ai_retention.sql, 1844_audit_log_retention.sql, 1845_audit_archive_export.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
