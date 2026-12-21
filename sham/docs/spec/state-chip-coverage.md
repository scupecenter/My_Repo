# Status chip coverage (WH-25)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## What
One StateChip component (components/TableKit.tsx) colours a state by its kind (open, wait, done, late, lock). It wraps the existing StatusChip, so shape, no-wrap and tooltip stay the same. Colours live in lib/stateKind.ts.

## Done in this change
- Register views (cards, gallery, feed) and Library Archive use StateChip instead of a hand-made span.
- suggestKind(name) gives a suggested kind from a state name (Approved is done). It is a suggestion only and is never applied silently.
- statesWithoutKind() lists states that have no kind, for the Settings warning.

## Not in this change (needs the state kind field on the server)
- The Settings warning list and the suggested kind shown beside it. Needs a kind field on register states.
- A kind column in exports (later).
- SiteMasterGrid chips already use StatusChip and are unchanged.

## Off by default
No setting. The look of existing chips does not change.
