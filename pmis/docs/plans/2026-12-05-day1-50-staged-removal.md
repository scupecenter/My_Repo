# DAY1-50 protected columns, phase 3: staged, safe removal of a column

Status: built (migration 8072, contract 0.15.8072). Stacked on phase 2 (migration 8071, hide with a reason).

## The ask
Removing a column should be a staged decision with a way back. A deactivated column is scheduled for removal with a
reason and a grace period; the removal can be cancelled; after the grace period, and when nothing depends on the
column, the admin finishes it. Finishing retires the column. No value and no record is ever deleted or rewritten.

## Design
- New nullable columns on `register_fields`: `removal_reason`, `removal_requested_at`, `removal_requested_by`,
  `removal_due_at`, `removed_at`, `removed_by`.
- New doors, owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, executed by `pmis_app`:
  - `admin_reg_field_removal_schedule(register, code, reason, grace_days, version)`: the column must be
    deactivated and not protected, and have no pending or finished removal. Grace period 1 to 90 days, 14 by default.
    Audit `register_field_removal_schedule`.
  - `admin_reg_field_removal_cancel(...)`: clears a pending removal. Audit `register_field_removal_cancel`.
  - `admin_reg_field_removal_finish(...)`: needs a pending removal past its due time and no dependent computed
    column, derive rule or link trigger (the dependency report of phase 1; presence in the template does not block).
    Marks the column retired (`removed_at`, `removed_by`) and turns every visibility switch off.
    Audit `register_field_removal_finish` with `values_kept: true`.
  - `admin_reg_field_lifecycle(register)` (created in 8071 by this track) is replaced to return the removal fields too.
- Trigger `register_fields_reactivate_clear`: reactivating a column through any path clears its hide and removal
  records, so reactivation is the way back from every stage, including retired.
- Existing shared column functions are not replaced. No new table, grant, role, row-level rule or permission key.
- API: `POST` and `DELETE /registers/{key}/fields/{code}/removal`, `POST .../removal/finish`; body `{reason}`
  (`grace_days` on schedule), optional `If-Match`; step-up on schedule and finish, like a delete.
  `GET /registers/{key}/fields` carries `removal_state` (none, pending, retired) and the removal fields.
- Web: deactivated rows show Schedule removal; a pending row shows its due date, Cancel and Retire (Retire is
  disabled until the due date); a retired row shows a chip. English and Arabic keys under `regcols.rm_*`.

## Tests
- Web: `pages/settings/RegisterColumnsRemoval.test.tsx`, `localSignIn.test.tsx` (route list).
- API: `register-columns.test.ts` (access, states, grace period, audit, values kept, reactivation). Needs a database; run by CI.
