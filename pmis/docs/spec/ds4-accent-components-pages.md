# DS-4 batches 28 to 39: accent and plain buttons on Button, links on the link variant

Status: built in this PR (PR #2321). Web only. No migration, no contract change.

## Why
Remaining screens used hand-styled buttons and links. DS-4 moves them onto the shared `Button` and `StatusChip` primitives so look and focus behavior come from one place.

## What this PR changes
- Batches 28 to 35: per-site table and default-filter bar, number sequences edit button, register state panel, start checklist open link (Button link variant), register links panel, site merge, link triggers and register rules buttons, dashboard share dialog, documents grid buttons.
- Batch 36: five small components on `Button` and `StatusChip`.
- Batch 37: `Button` accent priority and a `StatusChip` link variant.
- Batch 38: settings accent buttons on the Button accent priority.
- Batch 39: accent buttons in components and non-security pages.
- Reference notes: `docs/reference/ds4-switch-rollout.md` and `docs/reference/ds4-chooser-people-rollout.md`; one changelog fragment per batch.

## Not changed
Security pages, handlers, permissions, text, the API. Tests are updated only where markup changed.

## Rollout
Applies to every listed screen, always, with no setting.
