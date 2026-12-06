# Plan: server drafts for the comment and reply boxes (E6 follow-up)

Main (#1805) already keeps server drafts for dialogs, inline panels, the Settings pages (DraftRegion in Settings.tsx), the typed pages and the task and register drawers (DraftBar). Owner answer Q115: drafts live on the server only, nothing in the browser. This change closes the one remaining gap, the composers.

1. `MentionBox` (the comment and reply boxes of the task and register drawers) takes `draftId` (via `CommentsPanel`): with it the typed comment is kept with `useFormDraft` as a server draft per record (and per reply), offered back with `DraftNote` (Restore, Discard), and dropped on send.
2. The thread reply box of Messages does the same, one draft per thread.
3. The area switch is the guard's `composers` switch (no new setting, no new key, no migration, no contract change).
4. Not in this change: any browser storage, DrawerFrame drafts (the drawers that need them have their own), changes to the unsaved guard.
5. Test: `lib/formDraftEverywhere.test.tsx` (kept per record, offered after a reload, restored, dropped on send, nothing in localStorage).
