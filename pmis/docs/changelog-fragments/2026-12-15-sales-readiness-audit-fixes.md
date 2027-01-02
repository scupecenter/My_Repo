# Sales readiness audit fixes (migrations 9960–9968)

Exact-head audit blockers fixed in the same carrier: notification kinds register in place at
catalogue ord 176–183 (no wrapper, no collision); diagnostics delete before support cases in
data reset; audit export/seal select and hash one id range and verify checks count and hash;
the module gate refuses new use only (reads pass) and the module check reports expiry truthfully;
seat taking is locked and judged on reactivation, signed entitlements must equal the signed
payload, and re-import rewrites the whole signed record; the sales tick runs independently of
the notification-policy switch and the job gate fails closed for seeded-OFF codes; installed
version moves with 9966–9968 and rollback records the version rolled back to; tick/notify doors
are actor-checked and sales tables are closed to direct app reads; entitlements settings are
fully validated, signed-license import and the entitlements save require step-up, and one active
license is guaranteed by a partial unique index; signed-update verification is fail-closed (no
environment opt-out or key substitution, placeholder key refuses, one manifest read), the legacy
`/etc/gsdn-pmis/install.conf` is accepted until layout migration, and vendor key tools refuse
path traversal, private-key packaging and key overwrite; the settings screen surfaces every
section/mutation error, disables pending mutations and neutralizes CSV formula injection, and
the sales OpenAPI operations carry named schemas instead of open objects.
