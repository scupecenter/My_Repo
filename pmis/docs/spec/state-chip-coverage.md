# Status chip coverage (WH-25)

Status (checked against main 2026-12-04): built in part: `StateChip` is used in `apps/web/src/components/RegisterViews.tsx`. Coverage per screen was not checked.

## What
One StateChip component (components/TableKit.tsx) colours a state by its kind (open, wait, done, late, lock). It wraps the existing StatusChip, so shape, no-wrap and tooltip stay the same. Colours live in lib/stateKind.ts.

## Done in this change
- Register views (cards, gallery, feed) and Library Archive use StateChip instead of a hand-made span.
- suggestKind(name) gives a suggested kind from a state name (Approved is done). It is a suggestion only and is never applied silently.
- statesWithoutKind() lists states that have no kind, for the Settings warning.

## State kind on list values (migration 1498)
- list_values has a nullable `kind` column (open, wait, done, late, lock). Null means no kind is set. Nothing sets it by itself.
- Settings, Lists: a State kind select in the value form, a Kind column in the values table, and a panel on status lists (code or name says status, state or stage) that shows values with no kind and the kind suggested from the name. A suggestion is saved only when the admin clicks Apply, with a reason, through the existing value update.
- The API accepts and returns `kind` on list values (create, patch, read). The column check refuses any other value.
- Register records keep their fixed five states. A list field in any register (FieldValue) shows a value as a StateChip of its kind when the value has a kind and no admin colour. An admin colour set in Lists still wins, and Display > Value colours off keeps the plain text.
## Not in this change (needs the state kind field on the server)
- The Settings warning list and the suggested kind shown beside it. Needs a kind field on register states.
- A kind column in exports (later).
- SiteMasterGrid chips already use StatusChip and are unchanged.

## Off by default
No setting. The look of existing chips does not change.
