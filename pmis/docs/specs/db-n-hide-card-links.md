# DB-N part 3 - Dashboard: hide card links when the data is unavailable

Status: draft. No migration, no contract change. Web only.

A dashboard card that links to data the caller cannot see no longer shows the link.

## What it does

- The ops/finance cards (approvals, quality, readiness, scorecard) render their "open" link only when the card's data is available to the caller (`available`); otherwise the card shows its figures without the link.
- Print layout is unchanged (cards keep `print:break-inside-avoid`).

## Out of scope

- Changing which data each card shows.
- Any new no-access wording beyond the one no-access line from the earlier DB-N parts.
