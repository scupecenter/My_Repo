# Training record to contractor team link (R1)

Migration 1777 (mirror `db/sql/1777_training_team_link.sql`), stacked on the Training & Competency register (G-8, migration 1133). Additive: one optional field and one `register_links` row. No table, no grant, no permission change.

## Why
R1 (link all isolated registers) lists training_records with a team link as its remaining piece. The G-8 register declares no links of its own, and the register only exists on the G-8 branch, so the link stacks here.

## What it is
`training_records.team_record_id` (optional text) holds the id of a contractors record of record type team, declared in `register_links` (0409, enforce = false). The generic picker, the Related records panel on both sides, the orphan report and the filters come with the declaration; the check is switched on in Settings after the orphan check, like the older links.

## Tests
register-links.test.ts: the field and the link row are declared, the target is contractors/team, not enforced, and the migration runs twice without error.
