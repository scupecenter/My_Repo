# Two-factor for System Admin accounts (S-1 of the security review, migration 0908, contract 0.15.908)

A guarded switch makes two-factor sign-in mandatory for System Admin accounts. Off in the database so an upgrade changes nothing; the installer asks at a fresh install (default yes) and turns it on.

## Rules

- Guarded setting `security.mfa_admins` = `{enabled: false}`. Only a System Admin reads and changes it, through `mfa_admins_state` and `admin_set_mfa_admins` (reason of 3+ characters, step-up, If-Match, change-only, audited `mfa_admins_update` with before and after), in Settings > Security > Two-factor for administrators (`GET` and `PUT /settings/mfa-admins`).
- While on, `auth_mfa_required` (0143) also answers true for an active System Admin: a System Admin without two-factor cannot sign in with a password alone (401 `mfa_required`), the same door as the global `require_mfa` setting. The global switch is untouched; a valid MFA exemption still counts.
- Active sessions are untouched: the policy binds from the next sign-in. A System Admin who turns it on for themselves without two-factor keeps the current session and can set two-factor up from it (or turn the policy off).
- Turning it off is as easy as turning it on: same page, same audit.
- Installer (`tools/install/install-ubuntu.sh`): only on a fresh install (no recorded migrations and no users table when the run starts) it asks "Require two-factor sign-in for System Admin accounts?" - default yes, unattended (AUTO) answers yes - and sets the setting on as pmis_definer with an audit row `mfa_admins_install_default`. A re-run or an update never asks and never flips a policy an administrator changed after the install. The answer is kept in `install.conf` (`PREV_MFA_ADMINS`).

## Data reset

No new table; the setting row is part of the settings kept by a reset.
