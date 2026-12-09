# Finance hub aging bands (S5, part 1)

Status (checked against main 2026-12-09): 3 of 4 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Tests: API (4 bounds accepted, bad lists refused), `financeHub.test.tsx`, `financeAgingBands.test.tsx`.
- Check result: The plan's settings-panel web test (financeAgingBands.test.tsx) is absent; the aging-days strings exist only in i18n and the mock

The aging buckets of the open invoices on the Finance hub were two fixed bounds. They are now a list of 2 to 6 ascending day bounds in the same guarded setting (`ui.features`, section `finance_hub`, key `aging_days`), edited on Settings > Screens > Finance hub (add and remove a bound, EN/AR hints).

- Migration 1020 patches `ui_features_validate()` in place (idempotent). The seed `[30, 60]` stays, so nothing changes until a list is saved.
- `GET /finance-hub/summary` returns `invoices.aging` as an array of `{ upto, count }` (last entry `upto: null`, the open band). The hub card renders one row per band. The old `first/second/third` object is gone (only the hub read it).
- Not changed: the advance warning days, visibility rules, permissions.

## Done (verified 2026-12-09)

- migration 1020_finance_aging_bands
- aging {upto,count} in finance-hub.service.ts (lines 17, 116)
- pages/settings/FinanceHubSettings.tsx
