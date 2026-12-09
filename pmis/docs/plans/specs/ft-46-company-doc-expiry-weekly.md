# FT-46: weekly re-fire of the company_doc_expiry alert kind (8855, 0.15.8855)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Closes the open proposal in `pr-648-feat-alerts-company-document-expiry-kind.md`. It reuses the kind of 8035; there is no second engine.

## Change
- New optional param `repeat_weekly` (boolean, default false) on `company_doc_expiry`.
- Off or absent: one fire per document and expiry date (period `exp:<date>`), as before.
- On: the first fire is unchanged. While the document stays expired and not renewed, it fires again once per full 7 days past the expiry date, on the first daily run of that week (period `exp:<date>:w<n>`, n = 1, 2, ...). Nothing repeats before the expiry date. A renewed document is skipped as in 8035. `{{days}}` stays the days left (negative once expired).
- The unique key of `alert_rule_fires` (rule, period, target) does the de-duplication; no new table.

## Files
- `db/sql/8855_company_doc_expiry_weekly.sql` and the identical prisma migration: patch `alert_rule_params_errs` and `alert_rules_run` in place, idempotently, with anchor checks.
- `apps/api/src/settings/alert-rules.service.ts` (catalogue params), `contracts/openapi.yaml` (0.15.8855), `apps/web/src/api/schema.d.ts` (description), mock catalogue, `AlertRules.tsx` (checkbox `ar-repeat-weekly`), en and ar strings.
- Tests: `apps/api/test/alert-rules.test.ts` (params check, weekly weeks 1 and 2, same-week no repeat, not-yet-expired one fire, renewed skipped, default rule unchanged), `AlertRules.test.tsx` (switch hidden for other kinds, off by default).

## Not changed
No table, no RLS, no role grant added or widened (the final GRANT line repeats 8035's existing grant to `pmis_definer`), no data reset plan row, no permission key.

## Done (verified 2026-12-09)

- Optional repeat_weekly param on the alert kind, default off, one fire per document and expiry date when off: migration 8855_company_doc_expiry_weekly.
- Weekly re-fire while the document stays expired, weekly period keys, renewal skipped: migration 8855.
- Params catalogue, contract, schema types, mock catalogue and the settings checkbox with EN and AR strings: apps/api/src/settings/alert-rules.service.ts and the alert-rules settings screen.
- Tests: apps/api/test/alert-rules.test.ts and the alert-rules settings screen test.
