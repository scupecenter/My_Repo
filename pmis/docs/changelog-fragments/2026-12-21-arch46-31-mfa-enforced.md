# ARCH46-31 — MFA enforced by default, session binding settings

- `require_mfa` is on by default (migration 99993); an admin can turn it off in
  Settings > Security > Passkeys with step-up, confirmation and a reason, and a per-user
  exemption still skips it.
- Sign-in routes a not-yet-enrolled user into TOTP enrolment instead of refusing, so
  enforcement never locks a legitimate account out.
- Session device/IP binding remains a Settings choice (monitor by default, enforce with
  revoke/step-up/audit actions), so project mobility is not broken.
- Test helper sends a fresh Idempotency-Key on mutating calls (ARCH46-34).
