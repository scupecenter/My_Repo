# [DRAFT-SPEC] Item 10 More menu icon grid with search

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.



Source: the owner via main (chat go-ahead 01:24 local time Nov 27 2026: implement the full proposal, settings for everything, professional execution; standing order 7:06 PM: all remaining work as PRs). Definition from the owner own text; main confirmed 7:21 PM.

## Agreed requirements
- The More menu becomes an icon grid with a search box.
- Keyboard navigable; EN/AR labels; Settings to choose grid or list.
- Builds on the existing MoreMenu component (settings key per screen).

## Rules that apply
- Arabic RTL and English. A Settings entry for every behavior. Tip plus aria-label on icon buttons.
- Additive migrations only, no permission widening, nothing public, hide never delete.
- No partial coverage: the PR lists covered and excluded places and connections checked.
- A walkthrough step (browser test EN/AR spec; real-stack run for DB-touching work).
- Changelog entry (Arabic), contract version and migration number go in the PR body, never CHANGELOG.md.
- Any new table is classified in data_reset_plan() plus pmis_reset_owner grants.
- Merge only at real 8/8 on own head, inside a main-granted window.
- Status: spec only, no code yet. Built into this same PR later.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | More menu becomes an icon grid with a search box | MoreMenu in components/PageHeader.tsx; e2e/more-menu-grid.spec.ts |
| 2 | Keyboard navigable; EN/AR labels | 2026-11-28-more-menu-grid.md records Esc and arrow focus; i18n EN and AR |
| 3 | Settings to choose grid or list (setting per screen) | migration 0581_more_menu_mode; lib/appearance.ts more_menu list/grid |
| 4 | Walkthrough step (browser test EN/AR) | apps/web/e2e/more-menu-grid.spec.ts |
