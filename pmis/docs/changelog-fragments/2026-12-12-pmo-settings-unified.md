# 2026-12-12 — PMO settings doors unified (architecture priority 1)
**Fixed**
- `pmo_settings_json()` / `admin_save_pmo_settings(jsonb,text,integer)` had three divergent
  definitions (#3863 demand, #3871 maturity, #3913 sections); the last merged would silently
  overwrite the others. There is now one canonical definition (home: #3916, migration 9677)
  returning the union document with one version per section (`version`, `demand_version`,
  `maturity_version`); the identical text is carried in each carrier so every branch applies
  standalone, and `check-migration-reservations.mjs` fails if the copies ever diverge.
  Saves dispatch on payload shape and never drop stored keys (for example `min_total_score`).

- Migration reservation registry (`docs/reference/migration-reservations.md`) plus the CI
  check `check-migration-reservations.mjs`: one number, one owner; 9620 stays with #3885
  (#3888 is 9628) and the task reminder kinds sit at notif ord 73/74.
