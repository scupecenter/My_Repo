# Plan: local draft per form (E6)

1. `formDraft.ts`: save, read and clear a draft in the browser storage, keyed by form, with a 24 hour expiry; password and file fields are never stored.
2. `FormDialog` and `InlinePanel` save while typing, offer a restore message on reopen and clear the draft after a successful save or a discard.
3. English and Arabic wording for the restore message.
4. Tests: `formDraft.test.tsx`.
5. Not in this change: a server side draft, or any change to what a save sends.
