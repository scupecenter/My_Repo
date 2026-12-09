# Spec and plan: mandatory link before submit, per register link

Status: built in this PR (migration 5121). The check sits in one database trigger on the entry transition, so single submit, bulk and batch import share it. The record drawer asks a System Admin for the override reason after a refusal.

## What the owner asked
An option on each register link: when it is on, a record cannot be submitted until that link field holds a value that points to a real record.

## Existing parts on main
- Table `register_links` (key: `register_key`, `field_code`, with `is_active`); the link-fills rows and the link triggers (`link-fills.service.ts`, `spec-link-triggers.md`) use it. Both are opt-in, off by default.
- Settings: Settings, Automation and Alerts hold the per-link screens; writes need the admin settings right and carry a reason.

## Decisions (safest and most complete, nothing dropped)
1. New column `register_links.required_before_submit boolean not null default false`. Off by default, so no register changes behaviour until an admin turns it on for a link.
2. Applies at submit (L1 to L2), not at draft save. A draft can still be saved with the link empty; the submit button shows what is missing, by field name.
3. "Has a value" means the link field points to an existing, non-deleted record of the target register. A dangling link (target deleted) counts as empty. The same check runs in the API so the rule cannot be bypassed by the UI, by import or by bulk edit.
4. Batch uploads and template imports: a row with the required link empty is rejected at submit with the row number and field name, not silently dropped. Rows that are fine go through.
5. Records already submitted or approved are never changed or blocked by turning the option on; the rule applies to new submissions and to resubmissions after a rejection.
6. Admin overrides stay (owner answer 2026-11-04): a System Admin can submit on behalf with the link empty; it is audited with a reason.
7. Turning the option on or off is a configuration change: audited with before, after, who and a required reason. Turning it on shows how many open drafts it would block (a dry-run count).
8. No new role or permission key. The edit right is the existing admin settings right.

## Plan
1. Contract: `required_before_submit` on the register link settings read and write; a submit error code `link_required` listing the missing fields.
2. DB: migration adds the column with default false; `db/sql` and the Prisma copy byte-identical; the settings function and the submit check function get EXECUTE grants per the standing rule. No new table, so no reset decision beyond the column.
3. API: the submit path checks the active links with the flag for the record's register; one shared helper used by single submit, bulk submit and import apply.
4. Web: a switch per link in the existing link settings screen; at submit the drawer lists the missing links with a jump to the field; EN and AR strings.
5. Tests: flag off changes nothing; flag on blocks submit with the right message; draft save still works; dangling link counts as empty; import and bulk rows are reported; admin override audited; approved records untouched; dry-run count.
6. Docs: customer doc, Arabic changelog fragment, HANDOVER row.
