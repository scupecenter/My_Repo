# Email reset flow test (real SMTP)

`pmis/tools/check-email-reset-flow.mjs` proves the whole "forgot password" loop against the live stack, end to end, with no mocks: the reset request, the mail really leaving through the server's SMTP relay and landing in the account's mailbox (read back over IMAP TLS), the token link, the password change, and the old-password invalidation. It then runs the same flow once more to put the original password back, so the account is left exactly as found.

## Safety

- No production data wipes: the script never truncates, reseeds or resets data. The only thing it changes is the dedicated test account's password, twice, ending at its original value. The reset mails stay in the test mailbox.
- Use a dedicated test account with a dedicated mailbox, never a person's account.
- The reset flow allows 3 requests per account per hour; one run spends 2. On a 429 the script exits with code 3: wait one hour and re-run.

## Run

```bash
PMIS_BASE_URL=https://pmis.sham.local \
RESET_TEST_EMAIL=pmis.reset.test@example.com \
RESET_TEST_PASSWORD='current password' \
RESET_IMAP_HOST=mail.example.com \
RESET_IMAP_PASS='mailbox password' \
node pmis/tools/check-email-reset-flow.mjs
```

Optional: `RESET_IMAP_PORT` (993), `RESET_IMAP_USER` (defaults to the test email), `RESET_MAIL_TIMEOUT_MS` (240000 — the outbox worker sends once a minute), `RESET_IMAP_REJECT_UNAUTHORIZED=0` only for a self-signed relay you trust.

Exit codes: 0 pass, 1 a step failed, 2 bad environment or unreachable, 3 rate-limited.

## What one run checks

1. The account signs in with its current password.
2. `POST /api/v1/auth/local/password-reset/request` answers 202.
3. The reset mail arrives in the mailbox over real SMTP; it is found by its `X-Workspace-Kind: identity.password_reset` header (not the subject, so a rewording cannot blind the test) and the token link is read out of the mail itself.
4. `POST /api/v1/auth/local/password-reset/confirm` with that token answers 204.
5. Old-password invalidation: the previous password is now 401 at sign-in, the new one signs in.
6. Replay: the same token a second time answers 422 `invalid_code`.
7. Restore: the flow runs again back to the original password, and the original password signs in.

Nothing is printed that can leak: passwords and the token never appear in the output.

## When it runs

At the end of the work, after the final test suite, against the live stack. If no mail ever arrives, check first that the server has `SMTP_HOST` set: without it the outbox only records mails as `logged` and nothing is sent (see `docs/ops/new-device-mail-failure.md` for the failure conventions).
