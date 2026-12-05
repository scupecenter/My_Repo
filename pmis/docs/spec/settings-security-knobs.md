# Security knob as a setting (door-wiring audit follow-up, migration 4004, contract 0.15.4004)

Owner decision 2026-12-04: a hardcoded security-adjacent constant becomes a guarded setting, the current value as default.

- `mail.address_send_per_hour` (20): the mails one person may send to arbitrary (non-user) addresses per hour. `mail_send_to_address`
  (054/066) read a fixed 20; it now reads the setting.

The export download lifetime (`doc_job_update`, 037, a fixed `interval '7 days'`) is not a setting here. It is the Ops limit
`export.download_days` (Settings > Security > Limits, 1 to 30, default 7), the one authoritative knob chosen for that number; 4004
patches the limit catalogue and `doc_job_update` in place (anchored, idempotent, order-independent with the other migrations that
register the same limit).

The key is seeded by 4004, changes only through its audited door (`admin_set_address_send_cap` 1..1000; `admin.settings` edit for all
regions, a reason, audit row `settings_gap_update`), and is guarded against direct writes by the `settings_guarded_keys` triggers of 0072.
The API PUT (`address-send-cap` of `/settings/gap-settings`) adds a step-up, like the audit-visibility keys. One card on Settings > Data > Other settings.
