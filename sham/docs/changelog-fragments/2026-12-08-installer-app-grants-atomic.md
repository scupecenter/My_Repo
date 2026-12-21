## 2026-12-08: The installer applies the application role's permissions in one transaction
**Security**
- The installer now applies the file `db/sql/app_grants.sql` inside a single transaction (`psql --single-transaction -f -`). If any statement fails midway through the file, the whole file is rolled back, so no partially applied permissions remain on the application role `pmis_app`. The error still stops the installation as before.
**Changed**
- One line in `tools/install/install-ubuntu.sh`. No new tables, permissions or keys, and no change in behaviour on success.
