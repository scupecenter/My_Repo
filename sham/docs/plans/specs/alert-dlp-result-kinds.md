# DLP ending and failed result alerts (decision 4)

Two alert kinds in the existing alert rules (migration 1086, contract 0.15.1086). Notifications only.
Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Two alert kinds in the existing alert rules (migration 1086, contract 0.15.930). Notifications only.

- `dlp_ending {days_before}`: active sites with an open final-acceptance task (B15 civil, D18 telecom) whose DLP end date (`sla_start_date`) is within `days_before` days (default 30). This is the expiry notice for warranty / DLP, the only warranty date the system holds.
- `result_failed {register_key, field_code, fail_values, snag_field?}`: once per current, not voided record whose result field holds a failing value (a failed test, a rejected NCR) and whose snag link field, when named, is empty. It tells the audience to raise the snag or issue. It opens nothing itself: a daily job has no signed-in actor and raising a snag needs one (`qc_raise_snag`). Works for the acceptance tests register of #967 once it is on main (field `result`, values `Fail`, snag field `snag_record_id`) and for any other register.

Expiry for the other sources, checked in the code: Lease (`acquisition.lease_expiry_date`) and Fleet (`car_dispatcher.insurance_expiry`, `permit_expiry`) are register date fields, so `date_approaching` covers them, and the expiry radar (0360) already holds the Lease. Warehouse items have no date field at all, so there is nothing to alert on until an expiry date is added to items (a new field, not an alert).

Rollout: dlp_ending applies to all sites with B15 or D18; result_failed applies to any register chosen in the rule.
