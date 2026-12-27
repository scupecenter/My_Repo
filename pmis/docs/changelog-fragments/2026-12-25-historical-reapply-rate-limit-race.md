# Historical re-apply test rate-limit race

- `historical-reapply.test.ts` stores the unlimited import rate
  (`rate.import_per_minute: 0`) before the app starts and awaits one
  limits refresh, so the fire-and-forget initial refresh can no longer
  restore the default limit mid-test and fail uploads with 429.
