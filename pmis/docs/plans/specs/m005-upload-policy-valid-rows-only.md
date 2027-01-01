# m005: upload policy `valid_rows_only` (draft spec, nothing built)

Status: draft for the owner's review. This PR changes only this doc.

## What exists today
- Setting `imports.upload_policy` (migration 0492, Settings > Data > Imports): `enforce` (default) or `accept_incomplete`. API: `GET/PUT /settings/imports/upload-policy`, service `imports-settings.service.ts` (zod enum of the two values), reader `uploadPolicy()` in `master-import.service.ts`, test `apps/api/test/upload-policy.test.ts`.
- `accept_incomplete` opens the file's sites first through the existing lock switch (`locks.openRunSites`: unlock right per region, reason, step-up, audit per site), so data enters in any order.
- The test asserts that `valid_rows_only` is refused with 422 (the third value does not exist yet).

- Source of the row: `docs/spec/technical-decisions-2026-11-04.md` (data load, D49 part 3, 2026-11-27: "valid rows only follows separately"). Missing-data indicator today: Reconciliation shows, per site of the file, its status and missing data (migration 0085, `Reconciliation.tsx`), and the run summary shows missing headers and sheets.

## Gap
Three modes were asked for; two exist. No policy loads only the rows that pass validation and leaves the rest out with a report. Today a file with invalid rows is handled by the run's own diff and resolution steps; there is no per-file switch for "apply the valid rows, skip the others".

## Proposal (reuse only)
1. Add `valid_rows_only` to the enum in the migration function `admin_set_imports_upload_policy` and `imports_upload_policy_json().policies`, and to `policySchema`; `uploadPolicy()` returns it.
2. In `mi_apply_run`, under this policy, rows the comparison already marks as invalid (the existing diff kinds and resolutions, `DIFF_KINDS` and `RESOLUTIONS`) are skipped, not failed. Valid rows apply through the same path as `enforce`, so every rule, trigger, lock and audit stays as is. Sites are not opened (the lock switch belongs to `accept_incomplete` only).
3. Indicator: the Reconciliation run view marks each skipped row (site or register row) with its reason code, next to the per-site missing data that already shows. The run result lists the skipped rows with their reason code, in the existing run outcome and the existing run download. No new table: the skipped list is part of the run's stored result.
4. Settings page: one more radio in the Imports policy card, EN and AR text, same reason field and If-Match as today.
5. Tests: the existing 422 case for `valid_rows_only` becomes a 200 case; new cases: a file with one invalid row applies the others and lists the skipped one; `enforce` unchanged; permission and step-up unchanged.

## Not covered
No change to who may set the policy or to row-level security, grants or lock rules. No partial apply inside one row. No new import format.

## Decisions (2026-12-01, Instinct as tech lead; no permission, security or access change)
1. Invalid row = only the rows the comparison already flags (the existing diff kinds and resolutions). A row a trigger would reject at apply time keeps today's behavior: the run fails; it is never silently skipped.
2. The skipped-row list is kept inside the run's stored result for the run's own lifetime (same retention as the run record and its download). No separate expiry, no new table.
3. The normal Master upload only. The historical load is unchanged; `valid_rows_only` for it is a possible small follow-up, not part of this spec.

Connections: data reset plan unchanged (no new table); openapi and contract Versions line when built; relations map and HANDOVER when built.
