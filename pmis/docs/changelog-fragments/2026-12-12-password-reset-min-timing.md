## 2026-12-12 (fix): Restoring the fixed minimum timing of the password-reset request
**Fix**
- A password-reset request is never answered faster than a fixed minimum, and a request matching no account goes through a dummy argon2 verification as in sign-in; so how long the request takes no longer indicates whether the account exists.
- No change to the email sent, the link or any other timing.
