# Two-factor for System Admin accounts (S-1 of the security review, migration 0908, contract 0.15.908)

A guarded switch makes two-factor sign-in mandatory for System Admin accounts. Off by default for everyone, including fresh installs (owner decision 2026-11-30). Existing choices are kept on upgrades.

## Rules

- Guarded setting `security.mfa_admins` = `{enabled: false}`. Only a System Admin reads and changes it, through `mfa_admins_state` and `admin_set_mfa_admins` (reason of 3+ characters, step-up, If-Match, change-only, audited `mfa_admins_update` with before and after), in Settings > Security > Two-factor for administrators (`GET` and `PUT /settings/mfa-admins`).
- While on, `auth_mfa_required` (0143) also answers true for an active System Admin: a System Admin without two-factor cannot sign in with a password alone (401 `mfa_required`), the same door as the global `require_mfa` setting. The global switch is untouched; a valid MFA exemption still counts.
- Active sessions are untouched: the policy binds from the next sign-in. A System Admin who turns it on for themselves without two-factor keeps the current session and can set two-factor up from it (or turn the policy off).
- Turning it off is as easy as turning it on: same page, same audit.
- Installer (`tools/install/install-ubuntu.sh`): leaves the database policy off and creates the first admin without MFA. It does not ask to enforce MFA and never overrides an existing policy. After first login, use the Settings link to My Profile > Two-factor to enrol, then optionally enable administrator enforcement. Selectable enforcement for other roles is not part of this change.

## Data reset

No new table; the setting row is part of the settings kept by a reset.

## Lockout safety (security review)
- Fresh installs do not enable enforcement. Enrol before switching on administrator enforcement; the existing server-side recovery command is retained.
- Anyone locked out later (policy turned on, no two-factor yet, no other admin): `sudo bash pmis/tools/install/reset-two-factor.sh <email> --require`. For an admin who lost the authenticator the plain reset (no option) still applies, `--disable` switches two-factor off for the account.
- The installer-only door is `idm_installer_require_two_factor` (migration 0908): it only acts on an account whose two-factor is off, needs the installer's database role, and writes the audit row `two_factor_installer_required`.
- SSO sign-ins of a System Admin are held to the same rule (a multi-factor claim from the identity provider, see sso.md).

The original 0908 migration comments describe the superseded installer default. Its SQL already seeds OFF, so historical migration bytes and its mirror are unchanged.

## Existing recovery safeguards (verified 2026-11-30)

- Self-enrolment in My Profile already displays recovery codes once using the shared RecoveryCodesView. Its Continue control is disabled until the person confirms that the codes were saved. This change reuses it unchanged; it does not collect codes or show saved codes again.
- A server operator can reset a locked administrator's authenticator using `sudo bash pmis/tools/install/reset-two-factor.sh <email>`. The existing command prints a one-time enrolment code; use `--disable` only when intentionally turning MFA off. Server access is required. Do not send recovery or enrolment codes in tickets or logs.
- Optional enforcement should be enabled only after enrolling and safely saving recovery codes. Existing enrolled accounts and explicit policy are not disabled by updates.
- No first-login banner or general role selector is added here; those are separate proposals.
