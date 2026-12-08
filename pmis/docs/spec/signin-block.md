# Sign-in block (N-108, block part, migration 0904, contract 0.15.1631)

An explicit switch pauses new local sign-ins, for example while the database is moved. Independent of the maintenance window (0894): an announcement never blocks, a block never announces.

## Rules

- Guarded setting `security.signin_block` = `{enabled: false, text_en: "", text_ar: ""}`, off by default. Only a System Admin changes it, through `admin_set_signin_block` (reason of 3+ characters, step-up, If-Match, change-only, audited `signin_block_update` with before and after), in Settings > Security > Sign-in block.
- While `enabled`, `POST /auth/local/login` refuses everyone except a System Admin with 403 `sign_in_paused`, after the password passed and before the session is written. A wrong-password attempt still gets the same 401 `invalid_credentials` (the block is checked only after the password passed, so it leaks nothing). Two-factor, device-code and passkey sign-ins start from the same password step, so they pause too.
- Active sessions are untouched: the switch pauses sign-ins, it does not end sessions. Ending sessions stays its own audited action on the sessions screens.
- The sign-in page reads `GET /settings/signin-block/public` (no session; only `enabled` and the message in both languages; cached 30 seconds, rate limited per address) and shows the message while the block is on. Empty texts fall back to a default line.
- A System Admin always signs in, so the switch can always be turned off.

## Data reset

No new table; the setting row is part of the settings kept by a reset.
