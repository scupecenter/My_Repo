# Default width of a register list column in Settings (SUP-81 piece, contract 0.15.3071, migration 3071)

Status: built in PR #2302. Additive. Spec of the row: `docs/specs/registers-widening.md` (re-write of #484); customer doc `docs/customer/register-column-width.md`.

## Scope

- A register column's list width is a setting, not code: `PUT /registers/:key/fields/:code/list-width` on the existing register-columns door sets it, with a reason, audited like the other field flags.
- The register list (`pages/Register.tsx`) applies the width to the column; unset keeps the current default.
- Settings > Registers > Columns edits it on the same screen as the other per-column flags (EN/AR).

## Tests

- API `register-columns.test.ts`; web `registerColumns.test.tsx`; mocks updated.

## Excluded

- Field type widening and the other open details of `docs/specs/registers-widening.md`; per-user widths; saved-view widths.

## Connections checked

- Same door and rights as the existing column flags (`prefill-from-last`, `default`); audit and Settings audit trail reuse the existing mechanism; no new permission key; data-reset plan unchanged (setting lives on `register_fields`).

## Rollout

- Unset = current behaviour. No data migration beyond 3071's additive column.
