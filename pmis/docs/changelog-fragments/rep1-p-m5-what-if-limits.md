### Security: what-if run limits (REP1-P-M5, migration 2682)
- The what-if run and save now have a per-person rate limit and a time limit, both set in Settings > Security > Limits (Exports group): `rate.what_if_run_per_minute` (default 10, 0 means no limit) and `what_if.run_timeout_seconds` (default 30). A run that goes over the time is stopped and answers 422 `validation_failed` (`too_slow`) with a plain message; nothing is left half done.
- The region-null reads of what-if scenarios, already closed in 2681, are now pinned by a test.
- Additive migration only. English and Arabic labels for both settings.
