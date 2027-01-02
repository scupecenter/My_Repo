# One gate for every external attachment (file protection item 10)

- Mail, Jira, ERP, calendar and e-signature attachments — and any future source — enter through `AttachmentIntakeGate.accept()` only: source enabled in settings, size limit, magic-byte sniff, format allowlist, then `ProtectedStorage.put()` (the existing ClamAV scan point; malware is refused before storage, what is stored is encrypted under a random key). No parallel pipeline: a new source adds an enum value and a settings row.
- Per-source policy (enabled, max MB, formats) is the `intake.attachments` setting with an admin door (`GET`/`PUT /settings/attachment-intake`); e-signature defaults to PDF only.
- The mail inbox now passes its attachment through the gate (xlsx only, mailbox size limit) before any parsing; a malware or scanner-down verdict rejects the mail with the reason.
- A guard test fails when code outside the storage layer constructs a raw storage driver.
