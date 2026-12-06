# Optional session policy (2026-11-30)

Settings > Security > Limits uses the existing guarded, versioned, reason/step-up and audited ops.limits setting. session.max_concurrent = 0 means unlimited (default), range 0..1000. session.bind_device = 0 is off (default), 1 is on.

## Sign-in and concurrency

A per-user transaction advisory lock serializes session insertion. At a nonzero cap, a successful new sign-in ends the oldest live sessions needed to leave room for it. Revoked, expired and idle-timed-out sessions do not count. Changing the cap does not end existing sessions immediately; the next successful sign-in applies it. An audit row identifies each replaced session and its replacement. Existing security-log capture remains active.

A replaced browser sees a clear notice when its next API request runs and goes to sign-in. No push or guaranteed instant delivery is claimed, including offline tabs. A new sign-in is not rejected solely because the cap was reached.

## Browser binding

New sessions created while binding is enabled require a separate HttpOnly, SameSite=Strict cookie proof on every guarded HTTP request. The proof uses HMAC with the existing server context key and the session token; only the server can mint it. Cookies use Secure in production and /api path. It does not bind IP or User-Agent and does not prevent theft of both cookies or same-origin compromise. Existing sessions are not retroactively bound. Turning the option off releases binding; turning it back on checks sessions created as bound. A context-key rotation ends access to bound sessions and requires sign-in again.

## End all sessions

POST /me/sessions/revoke-all ends only the caller's sessions, including the current browser, with CSRF and audit. My Profile has a confirmation before calling it. The current browser returns to sign-in; other browsers lose access on their next request. Existing end-one and end-others controls remain.

## Verification required before merge

Database integration and simultaneous sign-ins must be tested on PostgreSQL. Cover cap 0/1/2, concurrent sign-ins, expired/idle exclusions, no change on a failed login, admin step-up/reason/If-Match, missing/wrong binding cookie, binding disabled, and cross-user revoke isolation. No deployment is part of this work.
