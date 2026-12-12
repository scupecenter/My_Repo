# Signed-license protection and protection screen (migration 9937, contract 0.15.9937)

Vendor-signed license documents (Ed25519, verified offline against the signed-update vendor public
key) with actual seat/module/expiry-plus-grace gates that refuse only new use — no kill-key.
Forged or unsigned documents are refused, logged, audited and notified centrally; unsigned
entitlement edits are refused in the database. Settings `sales.protection` with the full bilingual
protection screen (version, update-key fingerprint, license status, integrity status, rejection
log). Additive; mirror `db/sql/9937_signed_license_protection.sql`.
