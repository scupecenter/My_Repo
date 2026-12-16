-- 9662_require_mfa_description_sham: the stored description of the require_mfa setting names the system Sham, not the retired workspace name.
-- Mirror: db/sql/9662_require_mfa_description_sham.sql (kept identical to prisma/migrations/9662_require_mfa_description_sham/migration.sql).
--
-- WHAT THIS CHANGES. Migration 0143 seeded settings.require_mfa with a description that names the old
-- product name (the retired workspace name followed by "requires MFA ..."). The seed uses ON CONFLICT (key) DO NOTHING, so
-- editing the 0143 text does not update a database where 0143 already ran. This migration rewrites the
-- stored description in place, only where it still carries the old text, so a second run changes nothing.
-- A fresh database gets the new text from the 0143 seed itself (db/sql/142 edited in the same PR).
-- The guarded-keys trigger (settings_guarded_keys, migration 0072, extended to require_mfa by 0143)
-- allows this write: migrations run as the migration role. No table, grant, role or permission change.

UPDATE settings
   SET description = 'ADR 0002 item 3: Sham requires MFA at sign-in and step-up (local accounts: a TOTP code). Off until IT enables MFA. A per-user MFA exemption skips it.'
 WHERE key = 'require_mfa'
   AND description = 'ADR 0002 item 3: GSDN Workspace requires MFA at sign-in and step-up (local accounts: a TOTP code). Off until IT enables MFA. A per-user MFA exemption skips it.';
