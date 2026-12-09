# R3-6: autosave of typed input plus the leave guard

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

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
- Rollout completion (decRC-1, 2026-12-03): the standalone typed pages get the same DraftRegion under the new guard area `pages` (ui.features.unsaved_guard.pages, default true; migration 1630): NewSite (form.new-site), EmployeeId (form.employee-id), IntakeReview (form.intake-review) and the TemplateMapping field dialog (form.template-mapping; its save is a plain button, so a `drop` counter drops the draft after a real save). The sign-in and security pages (Login, ChangePassword, ForgotPassword, ResetPassword, InviteAccept, StepUp, TwoFactor) never carry a draft and are not part of the area. Q426 answered (owner, RULE-59): dialogs, Settings and these pages keep drafts.
- The same draft line as the drawers (`DraftNote`, the texts of `DraftBar`): the offer shows the time it was saved, "Draft saved HH:MM (not submitted)" shows while typing, and a quiet error line shows when the server could not keep the draft.
- Each follows the area switch of the leave guard (dialogs, inline, settings, pages): off where the guard is off.

## Not changed
No browser storage, no table, role, permission, API route or security setting. Checkbox, radio and picker-filled fields are not captured (picker values restore only when kept in a text input).

## Tests
formDraft.test.tsx (collect and key, restore, dialog saves to the server and never to localStorage, offers it again) and DraftRegion.test.tsx (save, reload, restore, save drops it), against the mock server.

## Retention (replaces the earlier local version)
The earlier browser-only version (PR 1003) kept a draft in `localStorage` for 24 hours. That local expiry is replaced by the retention of the server draft store (P10): 30 days, 200 drafts per user, 64 KB each. Nothing about drafts remains in the browser.

## Done (verified 2026-12-09)

- Server draft store with the drafts routes, 30 days, 200 per user, 64 KB each: migration 0065_p10_saved_views.
- Form draft library with the form.<id> keys, saved after typing stops, restore or discard, dropped after a real save: apps/web/src/lib/formDraft.ts and formDraft.test.tsx.
- Dialogs and the inline panel covered: apps/web/src/lib/formDraft.ts and the dialog components.
- DraftRegion around the settings tab sections except the security tab: apps/web/src/components/DraftRegion.tsx and DraftRegion.test.tsx.
- Standalone typed pages under the pages guard area, default on: migration 1244_unsaved_guard_pages.
- The shared draft line (saved time, typing hint, quiet error): apps/web/src/components/DraftBar.tsx.
