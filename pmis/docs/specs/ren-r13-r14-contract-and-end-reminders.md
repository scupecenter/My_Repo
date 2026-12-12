# Contract payment and delegation/role end reminders (R13, R14)

Migration 1532 (number is a placeholder, re-scan at push). Reuses the Expiry Radar settings `expiry.radar`; two new keys, `contract_payments` and `delegation_ends`, both off by default, lead days 14 and 7.

- R13: contractor contracts gain `payment_every_months` (6 or 12), `next_payment_date`, `payment_note`. Notice goes to the creator of the source Contractors record, else Matrix holders, else System Admins.
- R14: notice before a delegation or a role assignment ends: the person, then a manager who already has access to that person, else System Admins.
- Every recipient must be active, not deleted, not break-glass, and in scope. No right is created. Notice carries register, label, field, date and a link.
- One notice per source and step (sent-log `contractor_alerts_sent`). Called from inside `expiry_radar_notify()` (patched in place), so no new grant. Next payment date is filled from contract start plus the cycle when empty; a typed date wins.
- Settings exposure: both keys are read and edited on Settings > Alerts > Expiry radar (`contract_payments` / `delegation_ends` of `GET`/`PUT /settings/expiry-radar`: switch, lead days, and for the end reminders the roles/delegations/groups toggles; ar/en, mocks, OpenAPI schema). A save that omits them preserves the stored values; the register door alone would drop them, so the API merges them back in the same transaction (`admin_set_expiry_radar_reminders`, audited when changed).
- Not covered: Matrix step for R14 (no Matrix row for identity sources).
- Item 15: `group_members.ends_on` (date, optional). Group membership end reminders use the same `delegation_ends` setting (key `groups`, default on when the setting is on). The date only drives a reminder; it removes nobody. Setting the date uses the guarded writer `idm_group_set_member_end`; its EXECUTE grant to the app role is documented in the migration.
