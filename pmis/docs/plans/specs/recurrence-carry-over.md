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
- The recurrence link and carry-over shipped on main as migration 6021 (contract 0.15.6021), carry-over off by default. This carrier adds the carried-to read and the recurrence_of list filter: migration 8076_recurrence_carry_over with its db/sql mirror, byte-identical, contract 0.15.9877.
