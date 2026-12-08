# Log hygiene (S-6 of the security review, no migration)

Status (checked against main 2026-12-04): built, code found: `apps/api/src/common/redact.ts`, `apps/api/test/log-hygiene.test.ts`.

No behaviour change; this makes "no secrets in the journal" enforceable.

- `src/common/redact.ts`: `redact()` deep-masks sensitive keys (password, token, secret, OTP/TOTP, recovery code, authorization, cookie, private key, ...) in objects; `redactString()` masks the same keys in `key=value`, `key: value` and `"key":"value"` forms inside a free-text line.
- The unexpected-error log line (`problem.filter.ts`) passes the exception message through `redactString`. Request and error logging already strip the query string (`originalUrl.split('?')[0]`) and never log bodies or headers; the reset links and the email-in token travel in query, body or header, so they cannot reach a log line.
- eslint bans `console.*` in `src/` (the two CLI entry points keep it - their console output is the interface; the startup failure path in `main.ts` has a one-line exemption because the logger is not up yet).
- `test/log-hygiene.test.ts` enforces all of it: no console calls in src, no logger call line that names a secret (unless it goes through redact), the query-strip stays in both logging sites, plus unit tests of redact/redactString.
