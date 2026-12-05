# SUP-40: MFA off by default follow-ups - admin banner and server unlock (Telecom Site Delivery Workspace)

Follow-up of decSM1 (MFA off by default on fresh installs, #1348). Migration 1852, contract 0.15.1852.

- Banner: while a System Admin's own two-factor is off, a slim banner on every screen says so and links to My Profile, where the two-factor card enrols. Pure UI: it reads the session and /me, changes nothing. EN and AR.
- Server unlock: `tools/install/reset-two-factor.sh` (run as root on the server) now also clears the password sign-in lock (`local_credentials.locked_until`) through the new installer-guarded function `idm_installer_unlock(p_email)`, so a user locked out after too many wrong passwords is let back in by the same command that resets two-factor. The function is for the installer only (`pmis_migrator` membership, the same guard as the 0033 two-factor reset), writes an audit row (`sign_in_unlocked`) with the before and after of the lock, and does nothing when the user is not locked. No new table, no permission change.

Not covered on purpose: what "recovery codes with confirm" means for the enrolment flow is an open owner question; enrolment is unchanged here.
