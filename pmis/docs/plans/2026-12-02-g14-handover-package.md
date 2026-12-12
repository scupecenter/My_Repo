# G-14 Handover package auto-generation: plan

Spec: docs/spec/3620-handover-package.md. Contract 0.15.3621. Migration 3621 (prisma dir and db/sql file carry the same number).

## Scope (built, one PR)
- Setting `handover.autogen` (default OFF, admin only, reason, audited, If-Match), rules per approved Library form template.
- Hourly runner in the policy tick (`handover_autogen` job): task close and posted warehouse movements, issue and receipt (stock from the warehouse or bought direct).
- Generated copies keep manual edits; the runner never overwrites a copy (voided ones included).
- Settings card (Settings > Documents > Forms) and a package panel on the Library Forms page. EN and AR.

## Reuse
Library forms engine (templates, numbering, render, sanitizer). No new table, no permission key, no RLS policy and no new table grant: the migration adds columns to `library_generated_docs`, EXECUTE on its 8 functions and a column SELECT on 4 read-only columns for pmis_app.

## Open questions
PDF templates and "TI = TE" are not decided by the owner on record. Defaults: HTML layout, TE stream. See the spec.


API and DB tests run in CI only (not run locally). Merge waits for green CI.
