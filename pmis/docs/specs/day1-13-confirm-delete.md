# DAY1-13: a general confirmation before deleting or cancelling important items

Status: built in this PR (migration 4072, contract 0.15.4072). Spec kept for the decisions.

## Agreed requirements
Ahmed (3 Dec, relayed by the parent): he believes a warning before deleting or cancelling important items was agreed and built; the audit showed only the RESET typed-phrase flow and the audited destructive doors (FormDialog with a reason) existed. Decision: one shared confirmation pattern for every one-click delete/cancel of an important item, configurable in Settings, reused everywhere, no partial places. Pattern and default approved by the parent 3 Dec: master switch default ON, one switch per area, countdown option default 0 (off, up to 30 s), server-stored and audited, nothing in localStorage, no new permission key. Bulk delete in registers/records covered when it exists; a second sweep proves no one-click destructive action is left.

## What exists already (kept, not rewired)
- The project data RESET: its typed-phrase flow (phrase "RESET + db name", reason, step-up, second System Admin approval, retype at execution).
- The audited destructive doors (~16): FormDialog danger with a mandatory reason (users, warehouse, calendar, outbound, matrix, groups, online now, delegation, invitations, delay periods, register columns, entity locks, list values, holidays, user delete, snag cancel, workflow discard).
- The unsaved-changes guard (Decision 11) - a different concern.

## What was built
- Database (migration 4072, mirror `db/sql/4072_confirm_delete.sql`): the guarded ui.features setting gains the section `confirm_delete`: `enabled` (master, default true), one switch per area (`registers`, `plans`, `personal`, `field`, `lists`, `documents`; all default true) and `countdown_seconds` (0-30, default 0 = off; the wait before OK can be pressed on a high-risk confirmation). `ui_features_seed()` and `ui_features_validate(jsonb)` patched in place and idempotently (the 1444/0863 pattern); the write still goes only through `admin_set_ui_features` (guard, reason, If-Match, audit). A stored value without the section takes the seed. No table, grant, role or new setting routine.
- Web: `ConfirmDialog` (components/) - the radix dialog look of FormDialog, Cancel focused, danger button; `highRisk` adds the countdown of the setting (OK disabled with the seconds on the button, announced once, turns red with the action name after the wait). `useConfirm()` (lib/) - `ask({ title, body, confirmLabel, scope, highRisk })` resolves true right away when the master switch or the area is off, otherwise after OK; Cancel refuses.
- Settings > Screens > Interface: the Confirmations card (master switch, the six areas, the countdown length, a live dialog preview), saved with the rest of the page (reason, If-Match, audit).
- Converted to the shared dialog (12 places): daily-plan site remove; export-schedule delete; snag photo withdraw; dashboard template delete; dashboard layout reset; absence delete; checklist row remove; new-site draft discard; cancel of a pending email change; cancel of a pending phone change; calendar-feed disable; passkey remove (was a one-off FormDialog without reason); document slot file withdraw; label hide; sign-out with queued field actions (was a browser `window.confirm`).
- Register records: no record delete or bulk delete exists on main today (checked Register.tsx, RegisterBatch.tsx, api/registers.ts); the `registers` area switch covers them the day such an action is added.

## Second sweep (zero left)
Every `api.del` / `api.delete` / archive / discard / cancel call site in the web app is one of: the RESET flow; an audited FormDialog door (reason mandatory); converted in this PR; or not a destructive action (lock release, password reset). The unused `recordTemplates.archive` hook has no call site. No `window.confirm` remains in the app code.

## Relation to PR #1360
Supersedes with content carried: #1360's CountdownConfirm and Confirmations card are folded into ConfirmDialog and the Interface card, with the countdown and preview UX kept. #1360 stored both choices in localStorage (personal, per-browser); this PR stores them in the audited organization setting instead, per the approved pattern. #1360 stays open; when it rebases, its dialog and card parts drop and its other components (Toast, SaveBar, Toggle, ChangedBadge) are unaffected.
