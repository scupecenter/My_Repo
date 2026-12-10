# Settings review item 13: environment settings

Status: built in this PR (no migration, contract 0.15.3271).

## What it does
Settings > Data > Health (System Admin only) gains an "Environment settings" card: every setting the API reads from its environment, grouped, with the name, whether the server refuses to start without it, and only whether it is set. **A value is never shown**, for secret and non-secret rows alike.

Groups: Server (`NODE_ENV`, `PORT`, `HOST`, `COOKIE_SECURE`, `JOBS_ENABLED`), Database (`DATABASE_URL`, `DB_POOL_SIZE`), Encryption and signing (`LOG_HMAC_KEY`, `TOTP_ENC_KEY`, `PMIS_CONTEXT_KEY`, `FILE_ENC_KEY`, `FILE_ENC_KEY_ID`, `FILE_ENC_OLD_KEYS`), File storage (S3 and `STORAGE_DIR`), Virus scan (clamd), Web Push (VAPID), Mail (SMTP), Links (`APP_BASE_URL`, `APP_URL`), Logs (`LOG_ANCHOR_DIR`), Imports (`PMIS_IMPORT_MAX_ROWS`, `PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES`), PDF (Chromium), Dashboard (`DASHBOARD_CACHE_TTL_MS`) and First-time setup (the set-up CLI `PMIS_EMAIL`, `PMIS_EMPLOYEE_ID`, `PMIS_PHONE`).

## Data
Nothing is stored. New `GET /settings/env` (`getEnvSettings`, System Admin, 403 `action_forbidden` otherwise) reads the live `process.env` and returns `{ items: [{ name, group, required, secret, set }] }`; `set` is "a non-empty value is present", the value never leaves the server. The catalogue is the static list `ENV_SETTINGS` in `apps/api/src/settings/env-settings.ts`; a pure test checks it covers every name of the config schema (`config/config.ts`).

## Not done on purpose
No edit door: these settings live in the server environment by design, so the screen is read-only. The values stay on the server (a set secret is shown as "Set", nothing more). Security > Retention and every other screen are untouched.
