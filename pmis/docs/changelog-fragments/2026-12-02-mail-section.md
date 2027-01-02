# 2026-12-02 — Mail section (M5)

- A new mail section inside the system: each employee reaches their own company mail (Microsoft 365 via Graph, internal Exchange via EWS, or IMAP). Tokens are stored encrypted in a separate store the database does not read, and no admin or supervisor reads another employee's mail.
- Sync on demand from the mail page, and the sync window (how many days it pulls) is chosen by the employee from their settings.
- Sending passes through the same mail policy (0364): a refused address never reaches the provider at all, and every send is recorded in the audit log.
- Shared mailboxes (a branch of the section): a list of shared addresses, a member receives the message and finishes it, and receiving happens only once.
- The whole section is disabled by default; the System Admin turns it on from Settings ← Mail with a documented reason. A new `mail.self` permission is granted to each role from the permissions matrix.
- IMAP accounts send via SMTP: server, port and encryption are set from the account settings, with an optional separate SMTP password (stored encrypted with the mail password itself).
