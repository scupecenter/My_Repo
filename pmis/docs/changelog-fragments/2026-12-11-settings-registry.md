## 2026-12-11: central settings registry

**Addition**
- A central registry for all settings keys (the `settings_registry` table, migration 9639): key, group, type, default value, owning door and screen, with 111 keys the audit found in code, including `require_mfa` and `notify_admins.cooldown_minutes` with no screen until their doors arrive.
- Completeness check: shows any key present in code or in the settings table and not registered in the registry, and any row with no owning door or no screen.
- Two guarded doors to register a new key or change the attribution of a registered row (System Admin, with reason and If-Match, recorded in the audit log).
