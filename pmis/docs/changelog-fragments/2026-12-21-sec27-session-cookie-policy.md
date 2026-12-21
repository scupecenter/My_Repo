# SEC27-3 — Session cookie policy (migration 4007)

- Settings > Security > Limits gains 36 session keys: cookie SameSite, Secure
  requirement, locked HttpOnly, `__Host-` prefix, path mode, locked host-only
  domain, Partitioned, Priority, Max-Age mode, legacy-cookie clearing;
  remember-me (enabled, default, idle/absolute hours, require MFA, persistent
  cookie); concurrent per-user/per-device caps with evict/reject/revoke-others;
  IP/device-fingerprint binding (off/monitor/enforce, exact/subnet, UA/full,
  revoke/step-up/audit-only, update on step-up, grace); privilege-withdrawal
  revocation (keep/others/all, clear step-up, include grants); apply-to-existing
  and audit switches (create/end locked on).
- Default cookie is `__Host-sham_session` (HttpOnly, Secure, SameSite=Strict,
  Path=/, no Domain). Settings can never weaken HttpOnly, host-only domain, or
  a Secure deployment; SameSite=None/Partitioned force Secure.
- Login offers remember-me (public `GET /auth/session-policy`); the choice is
  carried through two-factor, passkey, enrolment and device-code steps.
  Concurrent-limit refusal answers 409 `session_limit`.
- Security log gains `session_created`, `session_binding_mismatch`,
  `session_limit_reached`, `privilege_sessions_revoked`; My Sessions shows
  remember/binding/expiry state. EN/AR labels, mock catalogue, OpenAPI/schema
  updated together.
