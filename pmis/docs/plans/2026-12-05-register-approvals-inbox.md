# Register approvals inbox (G-C12, contract 0.15.4995)

Gap G-C12 of the registers review (2026-12-05): the Approvals page lists tasks only. Register records waiting for a person showed only in each register list.

## What changes
- `GET /registers/approvals-inbox` (`tab` all/review/approve, `register_key`, `limit`): the latest version of each record, in every register the caller may view (module view and region), in review or approval where the caller is a holder (same `reg_is_eligible` test as the record's actions). A level claimed by another holder is left out; a level nobody can hold shows for System Admins. Oldest wait first. Read only. No migration, no new right, no table access change.
- Web: Approvals > Register approvals (`/approvals/registers`, EN/AR) with tabs and counts; each row opens the record, where the decision is made. A link back to the task inbox.
- Tests: web (list, tabs) and API (counts, tab and register validation).

Task approvals keep their own inbox.
