# Email inbox

Settings > Imports > Email inbox (C5-7, migration 10520): a dedicated mailbox receives forwarded mail with a spreadsheet
attachment (`.xlsx`).

- The mail gateway of the intake mailbox posts each forwarded mail to `POST /import-intake/email-in` (multipart: the fields
  plus one `file`). It authenticates with the shared token of the inbound-mail setting (`mail.email_in`, Settings > Security
  > Email-in, migration 0901) and the sender must be on the intake allowlist. The door is rate limited per address.
- The inbox is off by default. The setting `imports.email_inbox` holds the switch, the mailbox address (empty means any
  address the gateway accepts), the allowed senders (full addresses or `@domain`), the largest attachment (1–50 MB, default
  5; the server upload cap applies too — 5 MB by default), and whether a rejected or quarantined mail gets an automatic
  reply and whether its attachment is quarantined. Changed by a System Admin or an all-regions delegate of settings edit,
  with a reason, a step-up and If-Match; one audit row `email_inbox_settings_update`.
- The attachment is guarded (plain `.xlsx` only, no macros, no embedded objects, no external links, no zip bomb) and read
  with the free-layout reader. Its tables are scored against the `imports.inbox` rules (the DI-7 rule schema M5-4 owns):
  the best kind wins, a tie is broken site, then contractor, then user. Classified tables are staged in the review queue
  (`intake_stage`, the same loop as the file box, without a signed-in actor): a name already waiting is not staged twice, a
  name that already means a record is not staged, the match engine scores the rest. Nothing is linked or accepted here.
- A table that matched no rule but holds one column of names is kept as a paste preview: the names of every sheet are
  extracted at receive time, de-duplicated against what the mail staged, and shown in the review queue (IntakeReview).
  Choosing another sheet re-reads nothing. Staging the preview sends the names to the same queue, where a reviewer decides.
  The editable preview itself is M5-8.
- Every mail is recorded in `email_inbox_log` (sender + file + result: staged, preview, quarantined, rejected). A repeat
  Message-ID answers the existing row and stages nothing twice. The log is read by the holders of templates edit (the
  review queue right); the attachment itself is never stored — only its name, its SHA-256 and the names it carried.
- A rejected or quarantined attachment is quarantined with an automatic reply that explains the reason (the mail outbox
  sends it; one reply per Message-ID). Reviewers are told in-app when a mail stages a batch, with a link to the review queue.
- No new permission. The inbox log and the preview live under the review queue right; the gateway door is public by design
  (token + allowlist, like the inbound-mail door of 0901).
