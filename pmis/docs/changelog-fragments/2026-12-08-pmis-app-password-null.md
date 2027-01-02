## 2026-12-08: The old pmis_app role loses its password on repair
**Security**
- Migration 8856 (the case where both roles pmis_app and sham_app exist together) used to set pmis_app to NOLOGIN and leave its stored password. It now issues ALTER ROLE pmis_app NOLOGIN PASSWORD NULL, so the old credential is removed. Nothing changes on the normal path or in any permission.
