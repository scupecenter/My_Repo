# DI-5 merge gate: who may merge duplicate sites (Telecom Site Delivery Workspace)

Builds on extra-6 (migration 0823, spec `docs/plans/specs/extra-6-merge-sites.md`) and the intake stack (DI-1 to DI-5). Migration 1635, contract 0.15.1635.

- The merge itself is unchanged: preview, one transaction, the duplicate is hidden (never deleted), reason and audit with the counts and the clashes.
- The gate line of 0823 is patched in place to `merge_allowed()`: the System Admin may always merge (this cannot be switched off); a holder of `templates` edit for all regions may merge while the setting `imports.merge.templates_owner` is on. The setting is on by default.
- `GET /settings/imports/merge` returns the setting plus `can_edit` and `can_merge` for the caller; every signed-in user may read it. `PUT /settings/imports/merge` changes it: System Admin or a delegate of `settings` edit for all regions, a reason, If-Match, audited. `GET /settings/site-merge/log` lists the latest 50 merges (who merged which duplicate into which site, and when) for the people who may merge.
- Web: the switch and the merge log sit in Settings > Imports, under the review queue. No new permission key, no new table of rights: one setting row, and the merge log read from the audit rows.
- No automatic merge. Contractors and people have no merge step: a person is an account and a contractor is referenced by many registers, so they need their own decision.

Not covered on purpose: everything extra-6 already excludes (cross-region merges, undo, templates), plus any merge of companies, contractors or people.
