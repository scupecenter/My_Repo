# License entitlements, vendor support and offline packages

Migration 9927, settings `sales.entitlements`, off by default. The 9662 license stays proof of
purchase, not a kill-switch.

- **Seats, modules, expiry.** The active license carries `seat_limit`, `modules`, `edition`,
  `expires_at` and `grace_days`. `license_entitlements_json` reports seats used (active users),
  seats remaining, licensed modules, expiry and whether the installation is inside its grace
  window. Enforcement is opt-in: `enforce_seats` / `enforce_modules` default off, and an empty
  module list licenses every module.
- **Offline activation.** `activation_mode` online/offline with the SHA-256 fingerprints of the
  offline request and response; the key itself never reaches the database.
- **Vendor support.** `vendor_support_contracts` (contract reference, vendor, plan, contacts,
  hours, dates, included modules) beside the existing SLA policies and support cases; a case
  carries the vendor ticket reference, escalation time and diagnostics reference.
- **Diagnostics.** `diagnostics_packages` records a diagnostics bundle manifest and its
  fingerprint, what it includes (settings `diagnostics_include`), and the support case it belongs
  to. No secrets are included by construction: the manifest is what the admin chose to include.
- **Signed offline packages.** `offline_packages` records install/upgrade/patch packages with the
  manifest and signature fingerprints, the signing-key fingerprint, the compatibility matrix
  (from/to versions and constraints) and the recorded/verified/applied/rejected/rolled-back
  status. Only fingerprints are stored; verification happens on the customer's server.
- Duplicate unification: the setup wizard already consumes the branding, backup and license
  settings from their single sources (`consumed_settings`); this migration adds no second copy of
  any of them. The white-label/trial and import carriers are separate PRs and are not edited here.
- Writes need admin.settings edit, a reason, and are audited; while off, every function answers
  `not_found`.

- **Admin surface.** Settings > Data > Sales readiness carries the full bilingual section: the
  settings switches (off by default, including the three notification switches), seat/module/
  edition/expiry/offline-activation data, the support contract, the vendor ticket on a case, the
  diagnostics package and the signed offline package with its compatibility matrix. The admin only
  chooses, activates and adds data.
- **Central notifications.** `sales_license_expiry`, `sales_support_contract_expiry`,
  `sales_support_contract` and `sales_offline_package` are registered in `notif_catalogue` and sent
  through `notify_emit` to System Admins, each behind its off-by-default settings switch; expiry
  warnings run through `sales_entitlements_expiry_notify` (daily-job door, one per person/title/day).
- **Unified keys.** The setup wizard reads the owner settings only: `client.branding`, `client.trial`,
  `client.commercial_checklist`, `client.migration_import` and the `backup.*` drive keys; no second
  copy of branding, trial, checklist, import or backup values exists in this carrier.
