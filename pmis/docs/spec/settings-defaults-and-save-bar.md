# Settings redesign: switch rows, save bar, defaults reader (restack of #1395)

Status: built in this PR (PR #2451, branch restack/1395). Includes a small API reader and the localSignIn hybrid-list entry. No migration.

## What this PR changes
- Switch rows on every tab (Alerts, Workflow, SLA, Registers, Documents, Data, Identity) and the Screens tab; label Undo toast and shared banners for locked fields and direct approval (phase 5).
- Confirmations card: one choice for both patch keys.
- Settings save bar and unsaved banner on every page, with old and new values, page Save hidden, guard on 11 more pages, banner at the top.
- Non-default dot and chip, and dashboard live values.
- Grouped sidebar, start page, group cards and goals strip (phase 6).
- Settings defaults: a read-only reader of the shipped values, with a dot and chip for mapped sections. Every section that saves a keyed setting is mapped from its audit keys; the rest are listed with the reason.
- `GET /settings/defaults` added to the localSignIn hybrid list (carried from closed #1865).
- Coverage doc `docs/reference/settings-ui-coverage.md`, one changelog fragment per piece.
- The source files the union merge broke were re-merged from the true merge-base, both sides kept.

## Not changed
Stored settings values, permissions, existing endpoints.

## Rollout
Applies to every Settings page, always.
