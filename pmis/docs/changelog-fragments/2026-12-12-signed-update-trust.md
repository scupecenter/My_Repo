# Signed-update trust (migration 9967, contract 0.15.9967)

Settings `sales.update_trust` (signed updates required and downgrades refused by default,
trusted key fingerprint, notify on reject, key rotation note) with admin get/set doors, a
database guard on verified/applied offline packages, a downgrade guard on installer upgrade
runs, and a Settings section. Additive; mirror `db/sql/9967_signed_update_trust.sql`.
