# Plan note for PR #1976: Record the 0.15.9675 bullet for the prefill-from-last feature

Remaining scope, after the rename work was dropped by ruling (main's mirrors are immutable): this PR now only records the missing Version bullet 0.15.9675 in `contracts/openapi.yaml` for the prefill-from-last feature (B3; migration 0776, mirror `db/sql/775_prefill_from_last.sql`, main's name), plus its changelog fragment and these notes. No migration file is added, edited or renamed; no rollback files are involved. Spec note: `specs/pr-1976-rename-four-drifted-sql-mirrors-to-match.md`.

## Steps
1. Review the bullet text against migration 0776 and main's mirror 775_prefill_from_last.sql.
2. Run the contract lint in CI.
3. Land through the final review only.

## History
The branch first carried six mirror renames (107 -> 108_f20, 545 -> 546, 560 -> 561, 775 -> 776, 1092 and 1093 -> *_settings) with matching bullet edits. They were dropped by ruling; main's mirrors stay as they are.
