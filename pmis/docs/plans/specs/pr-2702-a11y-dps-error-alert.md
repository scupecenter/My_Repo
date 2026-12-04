# PR 2702: feat(web): one page shell for Settings: breadcrumbs, description, anchors, sticky Save/Discard (SL-2)

Status: built in this draft PR (branch `a11y/dps-error-alert`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/README_AR.md`: 1 file(s)
- `pmis/apps/web/src`: 25 file(s)

Migrations touched: 0.

## Commits
- a11y: announce the DailyPlanSettings load failure with role=alert (stacked on #2205)
- feat(web): Capacity planning on the shared settings bar (SL-2 batch 4)
- SL-2: PM schedules, goals and expiry radar use the shell bar (batch 3)
- SL-2: threads, interface and daily-plan pages use the shell bar (batch 2)
- SL-2: seven single-card Settings pages use the shell Save/Discard bar (batch 1)
- SL-2: wire MediaGeoSettingsCard into the shell bar
- SL-2: bar Save honours page validation and custom captions
- SL-2 rollout: shell bar on interface settings (home screen and display extras cards keep own saves)
- SL-2 rollout: shell bar on PM schedules
- SL-2 rollout: shell bar on notification policy (personal and escalation cards keep own saves)
- SL-2 rollout: shell bar on team scope match
- SL-2: un-wire mail policy and media geo (multi-card routes all skipped per Main); fix expiry radar refs

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
