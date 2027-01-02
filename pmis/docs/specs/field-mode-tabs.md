# [DRAFT-SPEC] N-093: Field mode bottom tab bar and photo retry

Status: built in this PR (web only; no migration, no contract change). Spec kept for the decisions.

## Agreed requirements
From the verified work list (N-093, source field mode follow-up): field mode (phase 1, contract 0.15.340 / migration 0411) shipped the offline photo queue. Missing: a bottom tab bar and verified retry. Append to the field mode work; mobile web only.

## Decisions and source
- Approved by the owner on 2026-11-28 ("build it all", all 109 items). Rules that apply: reuse existing mechanisms, never duplicate; Arabic and English everywhere; no half-built work.
- The field screen is one narrow page with three sections (my tasks, snags to fix, the outbox queue). On a phone this is a long scroll, so the three sections become three tabs of a fixed bottom tab bar: **Tasks**, **Snags**, **Queue**. The bar is fixed at the bottom with safe-area padding, each tab carries its count (open tasks, open snags of the chosen site, waiting + attention actions), and the current tab is marked with `aria-current="page"`. The screen opens on Tasks. The tab bar is part of the field screen only; nothing else changes.
- Retry verification: an action that needs attention (`retries_exhausted` or a refusal) gets a **Try again** button next to Discard. It requeues the action (state back to `waiting`, tries back to 0, the old reason and message cleared) and sends right away when there is a connection. The requeue rule lives in `lib/fieldSync.ts` (`requeue`) next to the other sync rules, so it is covered by the same unit tests.

## What was built
- Web: bottom tab bar of `pages/Field.tsx` (`field-tabs`, tabs `field-tab-tasks|snags|queue` with badges); the three sections show one at a time; the page keeps bottom padding so the fixed bar covers nothing.
- Web: the Try again button of an attention action (`field-retry`) and `requeue()` in `lib/fieldSync.ts`.
- i18n EN/AR: `field.retry`, `field.tab_tasks`, `field.tab_snags`, `field.tab_queue`.
- Tests: `lib/fieldSync.test.ts` (a requeue takes an attention action back to waiting with no tries spent, and a sync sends it); `pages/field.test.tsx` (the tab bar switches the three sections and marks the current tab).
- Relations map: unchanged (no table, no relation; the outbox stays on the device).
- OpenAPI: unchanged (no endpoint, no schema change).
