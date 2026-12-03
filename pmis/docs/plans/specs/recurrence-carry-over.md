# Recurrence link and meeting action carry-over (WH-29)

## Covered
- A draft created by a recurring schedule shows a read-only link to the previous draft of the same schedule, visible only to users who may read it; the register list can filter on this link to show drafts recurred from a given previous draft.
- New option in Settings > Registers > Columns: "carry open actions to the next meeting", off by default. When on, a meeting being entered shows a "carry open actions" button that copies the open actions of the previous meeting with the same title and region, once per action.
- The previous meeting shows a read-only "carried to" pointer to later meetings, derived from `carried_from`.

## Excluded
- Approved meetings are never changed; no permission change; no deployment.

## Connections checked
- Settings persistence; i18n EN/AR; the existing meeting actions and recurrence mechanisms; read permission gates the recurrence link.

## Docs
- Changelog fragment `2026-12-01-recurrence-carry-over.md`; spec note `docs/spec/recurrence-and-carry-over.md`; relations map updated.

## Registers adjusted
- Meeting registers: new read-only derived "carried to" display; no column or rule change.

## Rollout
- New migration (1487) with its db/sql mirror, additive only. Carry-over ships off by default. Not run locally; CI is the first run.
