# Note field with mentions (E12)

Status: built (migration 1100, contract 0.15.1100).

Reuse: `resolveMentions` (`@1234` tokens), `x_user_can_read` (the read filter of `reg_add_comment`), `reg_notify` kind `mention`, the mention picker of the comment box, the column format mechanism (`text` with options `{"format": ...}` like `long_text`).

Added: format `note` in the column admin functions (patched on their live definitions); `reg_note_mentions(key, record, field, body, mentions)` (same visibility and read checks as a comment, audit row with the people reached); `RegisterField.format`; `NoteInput` in the shared field input; the type in the column dialog.

Choices: only `@1234` tokens in the text are used (no separate id list), so no new request field. Notice only on a changed value. Test setup now also applies migration directories numbered 1000 and above.
