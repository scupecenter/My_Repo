# Plan note for PR #1956: WH-P2: packs, pallets, item variants, retro serials, shipment view

Extracted from the diff against `feat/wh-p1-shipment-fields`. It adds no scope. Spec note: `specs/pr-1956-wh-p2-packs-pallets-item-variants-retro-.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh-p1-shipment-fields`).

## Rollback
Revert the PR. The migration 3250_wh_inbound_packing.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
