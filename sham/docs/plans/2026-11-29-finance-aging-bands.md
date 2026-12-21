# Finance hub aging bands (S5, part 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The aging buckets of the open invoices on the Finance hub were two fixed bounds. They are now a list of 2 to 6 ascending day bounds in the same guarded setting (`ui.features`, section `finance_hub`, key `aging_days`), edited on Settings > Screens > Finance hub (add and remove a bound, EN/AR hints).

- Migration 1020 patches `ui_features_validate()` in place (idempotent). The seed `[30, 60]` stays, so nothing changes until a list is saved.
- `GET /finance-hub/summary` returns `invoices.aging` as an array of `{ upto, count }` (last entry `upto: null`, the open band). The hub card renders one row per band. The old `first/second/third` object is gone (only the hub read it).
- Not changed: the advance warning days, visibility rules, permissions.
- Tests: API (4 bounds accepted, bad lists refused), `financeHub.test.tsx`, `financeAgingBands.test.tsx`.
