# Empty states sweep

Status: built on branch `feat/empty-states-sweep` (draft PR). Not merged.

## Goal
Every list, table body and panel that can be empty shows the shared `EmptyState` (components/States.tsx) instead of a one-off `<p>` or `<div>`. Same look, same spacing, same test ids.

## Covered
- Panels and pages where an ad-hoc paragraph or card replaced the empty case, in `components/`, `pages/` and `pages/settings/` (including studio and workflow editors).
- Table bodies using `<tr><td colSpan>` with a text-only empty message.
- Existing i18n keys are reused, so the EN and AR texts are unchanged. No key is added or renamed.
- Existing `data-testid` values are kept as the `testid` prop. Where there was none, the default `state-empty` applies.

## Excluded
- `StandardTable`, `TableStandard`, `TableKit` (they already use the shared state).
- Security, permission, access, user, invitation, API token, password and log screens.
- Dropdown and picker rows (`picker.none`, nav search, command palette), inline "no value" or "no preview" notes, error and permission messages, and confirm dialogs.
- Already covered elsewhere: #2710 and #1016.

## Behavior
View-only change. No API, data or permission change.
