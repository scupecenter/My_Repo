# Calendar feed: contract end, lease end, absence (TRG-PROP-6)

## Covered
- The gap (triggers review C.6): the personal calendar feed had no contract end, lease end or absence kind. The calendar_feed section of ui.features gains three switches, all OFF: contract_end (Contractors rows the person created, contract_end), lease_end (Acquisition rows the person created, lease_expiry_date), absence (the person's own absences, from_date). One UNION ALL branch each in calendar_feed_events, guarded by calendar_feed_kind_on; the seed and the validation are patched in place (the 1444 pattern); Settings > Interface shows the three switches EN/AR.

## Excluded
- Own rows only, as every feed kind: nothing about anybody else. No table, grant, role or permission change; no deployment.

## Connections checked
- The 1444 kinds patch (seed, validation, feed, owner) applied in place and idempotently; the 0600 feed (own rows, token, no record text); the catalogue field codes (contractors.contract_end and contractor_name, acquisition.lease_expiry_date and contract_no, 0024); the absences table (0139).

## Docs
- Changelog fragment `2026-12-04-calendar-feed-end-kinds.md`; HANDOVER row; contract bullet 0.15.4118; `UiCalendarFeed` gains the three switches.

## Registers adjusted
- None. The feed reads Contractors, Acquisition and absences.

## Rollout
- Migration 4118 with its byte-identical db/sql mirror, additive and idempotent; every switch ships OFF. Not run locally; CI is the first run.
