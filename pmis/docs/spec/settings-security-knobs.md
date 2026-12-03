# Security knobs as settings (door-wiring audit follow-up, migration 4004, contract 0.15.4004)

Owner decision 2026-12-04: two hardcoded security-adjacent constants become guarded settings, current values as defaults.

- `documents.export_link_days` (7): the days a finished document export download lives. `doc_job_update` (037) read a fixed
  `interval '7 days'`; it now reads the setting.
- `mail.address_send_per_hour` (20): the mails one person may send to arbitrary (non-user) addresses per hour. `mail_send_to_address`
  (054/066) read a fixed 20; it now reads the setting.

Both keys are seeded by 4004, change only through their audited doors (`admin_set_export_link_days` 1..90,
`admin_set_address_send_cap` 1..1000; `admin.settings` edit for all regions, a reason, audit row `settings_gap_update`), and are
guarded against direct writes by the `settings_guarded_keys` triggers of 0072. The API PUTs (`export-link-days`, `address-send-cap` of
`/settings/gap-settings`) add a step-up, like the audit-visibility keys. Two cards on Settings > Data > Other settings.
