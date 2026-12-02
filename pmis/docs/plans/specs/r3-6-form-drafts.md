# R3-6: autosave of typed input plus the leave guard

## Rule followed
Owner answer Q115 and decision P10 (docs/spec/owner-answers-2026-11-04.md, docs/spec/open-questions.md Q426): unsaved work data is NOT kept in the browser (no localStorage); a draft is kept on the server for the user, with a "last saved" mark and an optional restore. The earlier browser-only version (PR 1003) is therefore not carried.

## What exists on main
- The leave guard (decision 11, lib/unsavedGuard): in-app links, Back, closing the tab, Cancel and Esc ask for Save and leave, Discard and leave, or Stay (setting ui.features.unsaved_guard).
- The server draft store (P10): GET/PUT/DELETE /me/drafts/{key}, 30 days, 200 per user, 64 KB each. Used by the task drawer (task.<id>) and the register drawer (record.<reg>.<id>) through useDraft and DraftBar. The API already accepts keys of kind `form.<id>` with no target check.
- The other drawers (audit log, system log, field changes, site map) have nothing to edit.

## What this adds
The same server store for the remaining places where something is typed, with no new table, route, permission or migration:
- lib/formDraft useFormDraft: key `form.<id>`; saved 1.5 s after typing stops (same AUTOSAVE_MS); text, textarea and select fields only (never password, file or hidden fields); offered back with Restore or Discard when the form opens again; dropped after a real save or Discard.
- FormDialog (dialogs with a reason, id = its test id) and its inline panel.
- DraftRegion around every Settings tab section except the security tab (id settings.<tab>.<section>).
- The same draft line as the drawers (`DraftNote`, the texts of `DraftBar`): the offer shows the time it was saved, "Draft saved HH:MM (not submitted)" shows while typing, and a quiet error line shows when the server could not keep the draft.
- Each follows the area switch of the leave guard (dialogs, inline, settings): off where the guard is off.

## Not changed
No browser storage, no table, role, permission, API route or security setting. Checkbox, radio and picker-filled fields are not captured (picker values restore only when kept in a text input). Q426 asks the owner whether dialogs and Settings screens need drafts too; this PR does that for them and can be narrowed if the answer is no.

## Tests
formDraft.test.tsx (collect and key, restore, dialog saves to the server and never to localStorage, offers it again) and DraftRegion.test.tsx (save, reload, restore, save drops it), against the mock server.

## Retention (replaces the earlier local version)
The earlier browser-only version (PR 1003) kept a draft in `localStorage` for 24 hours. That local expiry is replaced by the retention of the server draft store (P10): 30 days, 200 drafts per user, 64 KB each. Nothing about drafts remains in the browser.
