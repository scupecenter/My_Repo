# Security completion (99985)

Four completions, one carrier from `main`. Merge order note: migration
`99985` sorts after `9985` (mobile build, #4066) and `99983`/`99990`
(#4319), so on a fresh database the build tables exist when the hardened
token/exchange functions are installed; the guarded section also keeps the
migration safe where #4066 has not landed yet. The bounce suppression check
in `MailService.deliver` composes with #4319's email-API send path (same
`deliver` door); expect a small union there, keeping both the suppression
check and the provider branch.

## 1. Sensitive settings protection

- One permission per sealed secret: catalogue screens `admin.secret_smtp`,
  `admin.secret_vapid`, `admin.secret_mail_bounce`, `admin.secret_ai_write`,
  `admin.secret_mobile_push`, `admin.secret_mobile_build`,
  `admin.secret_integrations`; `secret_permissions` maps each secret key to
  its module (remappable by a settings admin, audited), `secret_can` decides.
- `GET /settings/secrets` lists only secrets the caller may view, with
  `has_secret`, key id and rotation state — never a value.
- `POST /settings/secrets/:key/rotation` (step-up + the secret's own edit
  permission, re-checked in the database doors) rewraps every store:
  transport SMTP/VAPID, AI write tokens, mobile push/build secrets, and
  integration vault connections (to the active master key). The bounce
  webhook secret is generated fresh and shown once. The Android signing
  keystore rotates by replacement on its own screen.
- Saving transport settings now also requires that secret's edit permission.
- Leak prevention: `redact` masks any key containing a secret word, plus
  Bearer tokens, JWTs, PEM blocks, AWS key ids and URL credentials in free
  text; mail error scrubbing and the export door's text payloads use the
  same scrub; AI dry-run diffs mask sensitive field values. Binary exports
  (xlsx/zip/pdf) remain built from masked fields by their handlers.

## 2. Build-trigger hardening

- Token: 32 random bytes, hash only, single-use, run-bound (9985) — now also
  a configurable TTL (5–30 minutes, default 30), one live token per platform
  (a new dispatch supersedes an unused one), and a per-actor dispatch ceiling
  per hour enforced in `mobile_build_token_create`.
- Rate limits (Settings, `mobile.build_guard`): dispatch/hour,
  exchange/15min, release/hour — enforced by `BuildGuardInterceptor` on the
  three doors and, for exchange bursts, again inside
  `mobile_build_inventory`.
- Audit: every dispatch/exchange/release attempt lands in
  `mobile_build_attempts` (`ok` / `refused` / `rate_limited`, platform,
  actor, hashed source; 90-day retention). Refusals are recorded by the
  interceptor on its own connection because a refusal raised in the database
  would roll its own audit row back. Attempts are listed on the settings
  screen.
- `server_url` allowlist (exact origin, fail closed): an explicit
  `server_url` on the dispatch door must be a bare https origin and an exact
  member of `mobile.build_guard.server_url_allowlist` (Settings, step-up,
  audited; validated again in `build_guard_cfg_save`); an empty allowlist
  refuses every explicit origin. At bake time both mobile workflows enforce
  the same rule from the `CONNECT_SERVER_URL_ALLOWLIST` repository variable
  via `pmis/tools/checks/server-url-allowlist.sh` (tested inside the
  mandatory RLS coverage job): an explicit input must be listed, the
  `CONNECT_SERVER_URL` variable must be listed when an allowlist exists, and
  blank with neither stays unset (runtime override).
- Fine-grained PAT, Actions-only, one repository: `build_repository` and
  `pat_expires_at` join the build-guard settings. `POST
  /settings/build-guard/verify-token` (step-up, audited as a `pat_verify`
  attempt) unseals the stored token inside the API process, refuses classic
  and OAuth tokens by format, then probes the fixed `api.github.com` host:
  the configured repository and its workflows must answer, a dispatch
  against a nonexistent ref must be refused for the ref (422 — Actions write
  proven, no run created), and contents, issues, pull requests,
  collaborators, hooks and Actions secrets must all be denied (403/404).
  Any other answer is over-privilege and fails verification with the
  findings named; the token itself is never returned or logged.

## 3. Mail bounce / complaint completion

- Signed webhook `POST /mail/bounce-webhook`: HMAC-SHA256 over
  `<timestamp>.<raw body>` (`x-mail-signature: sha256=…`,
  `x-mail-timestamp`, 5-minute window), rate-limited, off by default.
  Generic, Resend, SendGrid, Mailgun and SES/SNS payload shapes normalise to
  hard/soft bounce, complaint or dropped; unknown shapes are refused.
- Events are recorded once (dedup key), the suppression list is written per
  policy (hard/complaint/dropped at once; soft after a configurable
  threshold in a window), queued mail to the address is suppressed
  immediately, and System Admins are notified in-app (throttled hourly).
- Suppression before sending, twice: a `BEFORE INSERT` trigger on
  `mail_outbox` covers every producer door at enqueue, and the worker checks
  `mail_is_suppressed` at claim time. Mandatory security mail is exempt only
  while `exempt_mandatory` is on.
- Settings and screen (Mail settings): enable, provider, per-kind switches,
  soft threshold/window, notify, mandatory exemption, suppression expiry,
  webhook rate limit; manual suppress/release with reason; the signing
  secret is sealed, write-only, rotated from the secret registry.

## 4. AI human-in-the-loop

- `ai-hitl-policy.ts`: status moves, document attachments, sensitive
  registers and money/identity/credential/personal fields (or such words in
  comment text) are sensitive. A sensitive proposal never auto-executes —
  not in a relaxed scope, not on QC pass. It stays `proposed` with
  `approval_required: true` and `hitl.reasons` for the asker's explicit
  approval. Routine proposals keep today's relaxed-scope behaviour.
