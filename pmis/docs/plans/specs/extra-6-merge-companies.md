# Extra 6: merge duplicate companies (Telecom Site Delivery Workspace)

Settings > Data > Imports > "Merge duplicate companies" (System Admin only). Migration 1084, contract 0.15.1084. The sites part is 0823 (`extra-6-merge-sites.md`); this is the companies part, on the same approved pattern.

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; connections checked and listed in the PR body; one push per PR; contract history bullet, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md.

## Agreed details
Extra item 6 ("merge duplicate companies/sites") was approved in the extras batch of 28 Nov. The conflict behaviour approved for sites on 28 Nov applies here too: only what the one that stays lacks moves, nothing is deleted, nobody is picked silently where both sides hold something, and the merge is audited. The rollout rule applies the feature to companies as the same mechanism.

## How it is built (reuses the sites merge of 0823)
- A company is an `external_parties` row. The user picks the company that stays and the duplicate (search box reuses the global search, contractors group). `GET /settings/company-merge/preview` is read only: rows that move per table, what stays on the hidden duplicate, the primary-contact clash, and the conflicts.
- `POST /settings/company-merge` (reason, audited as `company_merge` with the counts and the clash) moves the rows in one transaction, then hides the duplicate: `external_parties.is_active = false`, `merged_into_party_id`, `merged_at`, `merged_by`. Nothing is deleted; the row and its history keep resolving.
- Moves (one transaction): `external_party_contracts`, `company_contacts`, `company_documents`, `company_score_adjustments`, `register_records.external_party_id`, `task_instances.external_party_id`, `task_delay_periods.external_party_id`, `daily_plan_rows.company_party_id`.
- `external_teams` move only when the company that stays has no team with the same name; a team with the same name stays on the hidden duplicate (its specializations follow their team).
- `company_onboarding` items move only when the company that stays has no row for the item; an item both companies have keeps the row of the company that stays and the duplicate's row stays on the hidden duplicate.
- The primary contact: when only the duplicate has one, it moves as is. When both companies have an active primary contact the admin picks (default: keep the one of the company that stays); the loser's `is_primary` is switched off and the contact moves as a normal contact. No contact is deleted.
- Refused (422 `merge_refused`): same company, unknown company, the two parties have different types, either party is a GECOL or HLC party (those feed the GECOL/HLC modules), the company that stays is hidden, the duplicate is already hidden or merged.
- Rights: no user permission changes. The functions are definer functions owned by `pmis_definer`; the grants are column-level (`UPDATE` of the party column) on the moved tables only. The audit log is append-only and is never rewritten.
- Links: register links point at record ids, not at parties, so they are untouched. `source_record_id` of the duplicate keeps pointing at the Contractors record it was projected from.

Not covered on purpose: merging parties of different types; merging GECOL or HLC parties; an undo (the duplicate is only hidden and the audit entry holds the counts); merging the typed fields (name, contract dates) of the company that stays. No AI features.

## Reserved numbers (re-verify live before building)
prisma 1084, mirror `db/sql/1084_merge_companies.sql` (byte-identical), label 0.15.1084.
