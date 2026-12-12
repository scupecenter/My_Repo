# Registers widening by config: the audit (report only)

Answers the open details of the registers-widening spec (#1838): which registers and fields
still need code to widen, and which of them the Columns screen cannot yet change. Read against
main (`register-columns.service.ts`, `ColumnDialog.tsx`, `register_fields` in
`prisma/schema.prisma`, `tablePrefs.ts`). Nothing changes with this report.

## What config already covers (no code)
Settings > Registers > Columns, for every register and log, built-in or custom (the XL-6 e3
audit pinned this): add a column of any of the 24 types; edit names EN/AR, required, section,
order, list catalogue, formula, auto-number, currency, visibility, child-list columns, import
aliases; set the default and the "From latest" prefill; change the field type with conversion
(step-up + confirm); deactivate (hide, never delete). Every write carries a reason and is
audited. New registers without code: Settings > Registers > Custom registers (0592).

## What still needs code
1. **A new field type.** The type set is the fixed 24-type enum `COLUMN_TYPES`
   (`register-columns.service.ts`): text, long_text, number, currency, percentage, date,
   datetime, yes_no, list, multi_list, user, multi_user, site, multi_site, external_party,
   warehouse_item, email, phone, link, document, computed, auto_number, scan, child_list.
   A 25th type needs code: the enum, the db validation of its values, the cell editor and
   display, the import and export mapping.
2. **A seeded (`is_system`) field of a built-in register.** By design the Columns dialog locks
   a protected field to names, section and visibility. Changing its type, required flag,
   options, default or formula is a code change on purpose: those fields are wired to product
   behaviour, and the lock is the guard.
3. **Column width as an admin default.** `register_fields` has no width attribute. Width today
   is a per-person table pref (`tablePrefs.ts`: `width` per column, auto from the column
   definition, capped 60-640px). An administrator cannot set a default width for everyone from
   Settings; making widths admin-configurable needs an additive `width` on `register_fields`
   plus one line in the pref resolution (admin default < personal pref).

## What the Columns screen cannot change, by register
None by register: the screen's picker lists every register and log, built-in or custom, and the
endpoints are register-agnostic. The limits are per field (the three items above), not per
register.

## Where the remaining widening options sit
All in the existing Settings > Registers > Columns screen. Item 3, if wanted, is its own small
spec (one column, one read line, no new right). Items 1 and 2 stay code work by design.
