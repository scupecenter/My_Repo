# Plan: a draft per form (E6)

Reworked onto what main already has. `lib/formDraft.ts` (`useFormDraft`, `collectDraft`, `restoreDraft`) keeps the draft on the server for the user (owner answer Q115: nothing in the browser), and `FormDialog`, `InlinePanel` and `DraftRegion` already use it with the restore and discard message (`draft_found`, `draft_restore`, `draft_discard`, en and ar).

The earlier version of this PR kept the draft in browser storage with a 24 hour expiry. That is dropped: it would duplicate the server drafts and break Q115. Nothing from it is missing on main: text fields only, never password or file fields, one draft per form, removed on save or discard, restore only fills the fields. Expiry is the server drafts retention.

This PR now carries only these notes. No code change.
