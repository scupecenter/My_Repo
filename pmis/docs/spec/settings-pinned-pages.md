# Settings redesign with pinned Settings pages (restack of #1547)

Status: built in this PR (PR #2455, branch restack/1547). No migration of its own.

## What this PR changes
- Settings pages can be pinned into the menu Favourites (pin item 5), with a HANDOVER line, a README bullet and an Arabic fragment.
- Same Settings UI pieces as the stack below it: switch rows on every tab, label Undo toast, shared banners, grouped sidebar and start page (phase 6), save bar with old and new values and the unsaved banner, non-default dot and chip, one choice for both confirmation patch keys.
- SQL mirror names renumbered to match their migrations: 665_capacity_plan to 666_capacity_plan, 759_expiry_radar_screen to 760_expiry_radar_screen. Content unchanged.
- Files emptied by the last main-in restored, additive (the PR's content plus main's lines); source files the union merge broke re-merged from the true merge-base.
- Coverage doc `docs/reference/settings-ui-coverage.md` and `202701021422_confirmation_prefs.sql` mirror.

## Not changed
Stored settings values, permissions, endpoints.

## Rollout
Applies to every Settings page and to the menu Favourites, always.
