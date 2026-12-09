# Duplicate record, rollout to Warehouse and Daily Plan

Goal: the Duplicate action of the registers is also offered where a record is created from a form.

- Warehouse item: `Dlg` mode `new` takes an optional `from` item; `open()` prefills it. Code left blank.
- Daily Plan row: `copyToNext` calls the existing add-site and save-row operations for the next working day with fresh versions.
- Tests: `warehouse.test.tsx` (duplicate fills the form, code empty), `dailyPlan.test.tsx` (copy shows the result).
- i18n: `rowActions.duplicate` (reused), `dailyPlan.copy_next`, `dailyPlan.copied_next`, EN and AR.
