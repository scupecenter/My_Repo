# Two-factor for System Admin accounts (S-1 of the security review, migration 3011, contract 0.15.3011)

A guarded switch makes two-factor sign-in mandatory for System Admin accounts. Off in the database so an upgrade changes nothing; a fresh or unattended install never turns it on and never enrols the first administrator automatically (owner decision 29 Nov, decZ88: off by default on a fresh install, with the admin banner and the recovery paths).

## Rules

- Guarded setting `security.mfa_admins` = `{enabled: false}`. Only a System Admin reads and changes it, through `mfa_admins_state` and `admin_set_mfa_admins` (reason of 3+ characters, step-up, If-Match, change-only, audited `mfa_admins_update` with before and after), in Settings > Security > Two-factor for administrators (`GET` and `PUT /settings/mfa-admins`).
- While on, `auth_mfa_required` (0143) also answers true for an active System Admin: a System Admin without two-factor cannot sign in with a password alone (401 `mfa_required`), the same door as the global `require_mfa` setting. The global switch is untouched; a valid MFA exemption still counts.
- Active sessions are untouched: the policy binds from the next sign-in. A System Admin who turns it on for themselves without two-factor keeps the current session and can set two-factor up from it (or turn the policy off).
- Turning it off is as easy as turning it on: same page, same audit.
- Installer (`tools/install/install-ubuntu.sh`): it never asks and never turns the policy on - a fresh install, an unattended run, a re-run and an update all leave the setting as it is (decZ88). An administrator turns it on later in Settings.

## Data reset

No new table; the setting row is part of the settings kept by a reset.

## Lockout safety (security review)
- Policy turned on before the first admin has two-factor (the only admin would be locked out): `sudo bash pmis/tools/install/reset-two-factor.sh <email> --require` puts the account into "required, not enrolled" and prints a one-time enrolment code (shown once, 72 hours). At the next sign-in the admin enters the password, then the code, and sets up the authenticator app.
- Anyone locked out later (policy turned on, no two-factor yet, no other admin): `sudo bash pmis/tools/install/reset-two-factor.sh <email> --require`. For an admin who lost the authenticator the plain reset (no option) still applies, `--disable` switches two-factor off for the account.
- The installer-only door is `idm_installer_require_two_factor` (migration 3011): it only acts on an account whose two-factor is off, needs the installer's database role, and writes the audit row `two_factor_installer_required`.
- SSO sign-ins of a System Admin are held to the same rule (a multi-factor claim from the identity provider, see sso.md).
