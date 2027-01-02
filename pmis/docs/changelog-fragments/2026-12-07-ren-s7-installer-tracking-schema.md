## 2026-12-07: the installer records migrations in the existing tracking schema
**Change**
- `install-ubuntu.sh` records each migration it runs in the existing tracking schema on the database: `sham_admin` if present, otherwise `pmis_admin` for compatibility with older databases. No new schema is created unless neither exists, and the schema is chosen at runtime for each check and each insert. Setup keeps a `sham.migration_level` row beside the old `gsdn.migration_level` row. `restore-drill.sh` reads the existing schema. No migration, setting, permission or deployment.
