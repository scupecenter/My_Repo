# Plan note for PR #1152: feat: one view switcher set (item 7): Sites gallery/chart/pivot, Daily Plan board/calendar, Approvals calendar, movements calendar/timeline

Extracted from the diff against `feat/phone-cards-pages`. It adds no scope. Spec note: `specs/pr-1152-feat-one-view-switcher-set-item-7-sites-.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/phone-cards-pages`).

## Rollback
Revert the PR. The migration 0996_card_mode_defaults.sql, 996_card_mode_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
