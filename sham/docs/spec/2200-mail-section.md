# M5 — the Mail section (migration 2200)

## What it is
A Mail section inside the system: every employee connects their own company mailbox and reads and sends mail at `/mail`; a shared-inbox queue is a sub-module for team addresses. The section is off by default (`mail.module` = {"enabled": false}) and a System Admin turns it on in Settings → Mail with a reason, a step-up and If-Match (`admin_set_mail_module`); the change is audited (`mail_module_update`).

## Rights
- The permission key `mail.self` (view) gates every mail door. No grant is seeded: until a System Admin grants it per role in the Matrix, the 0702 no-grants notice lists it. A System Admin passes `app_can` always.
- Row security: the owner alone reads and changes their mailbox, messages, attachments and sync log (`user_id = app_actor()`). No manager, no admin reads another's mail.
- `mail_account_secrets` is definer-only: pmis_app has no grant at all; only the doors `mail_secret_put`/`mail_secret_take` touch it.

## Secrets
Tokens and passwords are encrypted API-side (AES-256-GCM envelope `v1:`, the account id is the authenticated data, the key is TOTP_ENC_KEY — the same machinery as the TOTP secrets). The plaintext never reaches the database.

## Providers
`apps/api/src/mailbox/providers.ts` is the provider-agnostic interface (`check`, `fetch`, `send`):
- **graph**: Microsoft Graph per-user OAuth (refresh token in the secret store, tenant_id + client_id in config); delta sync with a cursor; sendMail.
- **ews**: on-prem Exchange Web Services over HTTPS (SOAP, basic auth): FindItem sync, CreateItem send.
- **imap**: on-prem IMAP over TLS (LOGIN/SELECT/FETCH) for reading; sending goes over SMTP (RFC 5321, EHLO/STARTTLS/AUTH LOGIN, dot-escaped DATA) using the `smtp_host`/`smtp_port`/`smtp_tls`/`smtp_username` config keys. The SMTP password is the mailbox password, or an optional separate one carried in the same encrypted envelope.

## Sync and retention
The sync is on demand (`POST /mailbox/sync`): the API fetches from the provider, sanitizes every HTML body with the Library allow-list (W5, `sanitizeHtml`) and stores through `mail_sync_write`. The employee chooses the sync window in Settings → Mail (`config.sync_window_days`, 1-365 days); older mail is not stored. There is no auto-delete of stored mail.

## Sends
`POST /mailbox/send` asks the database first (`mail_send_guard` → `mail_policy_check` of 0364): a refused address never reaches the provider. Sends land in `mail_sync_log` (kind send) and in audit_log (`mail_send`); sync errors land in `mail_sync_log` and on the account row (`status = error`, `last_error`).

## Shared inboxes
`mail_shared_inboxes`/`mail_shared_members`/`mail_shared_items`: a System Admin maintains the list in Settings → Mail → Shared inboxes (reason + step-up, audited `mail_shared_save`). Members read the queue; `mail_shared_claim` claims an open item exactly once; `mail_shared_done` closes it with a note.

## Data reset
All eight tables join the KEEP list of `data_reset_plan` (patched in place); a project data reset does not touch mail.

## API
`GET/PUT /mailbox/module`, `GET/PUT/DELETE /mailbox/account`, `POST /mailbox/sync`, `GET /mailbox/messages`, `GET /mailbox/messages/:id`, `POST /mailbox/messages/:id/read`, `POST /mailbox/send`, `GET /mailbox/sync-log`, `GET/PUT /mailbox/shared`, `GET/POST /mailbox/shared/:id/items`, `POST /mailbox/shared/items/:id/claim`, `POST /mailbox/shared/items/:id/done`.
