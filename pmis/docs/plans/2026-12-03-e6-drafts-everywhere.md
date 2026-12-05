# Plan: local drafts for drawers, Settings pages and composers (E6 follow-up)

1. `DrawerFrame` keeps what was typed in the drawer, one draft per drawer and record (test id and the current record), and shows `DraftNotice` (Restore, Discard) when it opens with a kept draft.
2. `UnsavedGuard` with scope settings or composers keeps what was typed in the page content (`#main-content`, fields with a test id, name or id) and shows the same notice. A guard that should not keep drafts passes `draft={false}`.
3. The guard's leave dialog calls the new `onLeave` of each source when the person leaves for good (Discard, or Save and leave); a save, or a clean close, clears the draft as well.
4. Same rules as the dialog drafts (#1003): local only, 24 hours, never password or file fields, Restore only fills the fields, the area switches of the guard decide (no new setting).
5. Test: `lib/formDraftEverywhere.test.tsx` (page restore and discard, drawer restore, no notice without a draft).
6. Not in this change: a server side draft, or any change to what a save sends.
