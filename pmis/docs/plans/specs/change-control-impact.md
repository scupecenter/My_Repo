# Change cost and time impact (R-3 21a)

## Covered
- Optional `cost_impact` (number) and `time_impact_days` (number) on the Change Control register, new Impact section. Standard change-order practice prices a change and records its days impact; the register tracked neither.

## Excluded
- No new table, no grant, no permission or role change; no deployment.

## Connections checked
- The generic register form renders the new fields without web changes; seeded EN/AR labels.

## Docs
- Changelog fragment `2026-12-04-change-control-impact.md`; HANDOVER row.

## Registers adjusted
- Change Control: two optional number fields in a new Impact section.

## Rollout
- Migration 8063 with its byte-identical db/sql mirror, additive and idempotent. Not run locally; CI is the first run.
