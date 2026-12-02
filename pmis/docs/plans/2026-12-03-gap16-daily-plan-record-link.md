# Plan: gap 16 daily-plan record link

1. Migration 4135 and mirror: columns, check, index, helper, patches.
2. Contract: `DailyPlanRowInput` and `DailyPlanRow` fields, `UiDailyPlanLink`, Versions 0.15.4135, regenerate `schema.d.ts`.
3. Web: Interface switch, Daily Plan row dialog (register and record of the row's site), EN and AR text, mock validation.
4. Tests: settings test, source-text test (anchors, site limit, off by default).
5. Rollout: columns are nullable; the door refuses a link until the switch is on.
