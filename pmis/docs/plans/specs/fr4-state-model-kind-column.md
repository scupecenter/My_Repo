# FR-4: one state model - the kind column (as-built)

As-built record of the FR-4 pull requests (#1485 step 1, #1490 step 2a, #1497 step 2b batch 1), written from the code at their heads. It records what exists, not a plan.

## The model

A state kind is one of seven fixed values: `open`, `progress`, `waiting`, `done`, `late`, `rejected`, `neutral` (default `neutral`). The kind is global: the same seven everywhere, with the tone of each kind chosen once in `apps/web/src/lib/stateKinds.ts` (`KIND_TONE`). A value colour chosen in Settings > Lists still wins over the kind tone, as the register lists already did.

- open: openBg/openInk; progress: openBg/openInk; waiting: waitBg/waitInk; done: doneBg/doneInk; late: lateBg/lateInk; rejected: lateBg/lateInk; neutral: lockBg/lockInk.
- States that have no list value map to a kind through a fixed table `SYSTEM_STATE_KIND` (record state: entry open, in_review progress, in_approval waiting, approved done, rejected rejected, voided neutral); an unknown code is neutral.

## Step 1 (#1485, migration 1382, contract 0.15.1382)

`list_values` gains `kind text NOT NULL DEFAULT 'neutral'` with a CHECK over the seven values. The shipped state lists are backfilled by catalogue code and value code (ActionStatus, AdvanceState, BookingState, DeliverableState, InvoiceState, SiteStatus, EquipmentStatus, and the other state lists); cancelled values, severities, kinds, types and units deliberately keep `neutral`. The admin list save accepts the kind and the list and register-field payloads return it (field options and child-list column options). Test `apps/api/test/fr4-state-kind.test.ts`. No endpoint, permission or stored-data change beyond the additive column.

## Step 2a (#1490, web only)

`apps/web/src/lib/stateKinds.ts` (the seven kinds, `KIND_TONE`, `SYSTEM_STATE_KIND`, `kindOfState`, `inkOn`) and `apps/web/src/components/StateChip.tsx` (the one chip for a state: label is the value's own label, tone from the kind, a value colour wins). `tools/check-tone-maps.sh` refuses a new page-level state-tone map outside an allowlist of the maps that existed when the model was introduced; the CI job runs it ("No new state-tone maps (FR-4)"). Test `StateChip.test.tsx`. No page converted in this step.

## Step 2b batch 1 (#1497, web only)

The components switch to the shared model: every local state-tone map in `apps/web/src/components` (16 files) becomes a kind map over the seven kinds rendered through `KIND_TONE`, and the register record state everywhere (RegisterDrawer, Register, RegisterViews, RegisterQuickPreview) follows `kindOfState`. A record in `rejected` now shows a chip (it had no tone before). Cross-file exports were renamed (`ONB_STATE_KIND`, `NEED_KIND`, `TRIAGE_KIND`, `TASK_STATE_KIND`) with their import sites updated. The guard reads multi-line maps and its allowlist drops the 16 converted files.

## Remaining (stated in the branches' own notes)

16 page files remain on the guard's allowlist for later batches, and the Settings colour table lands in a later step.
