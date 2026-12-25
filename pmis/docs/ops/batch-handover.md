# Batch Handover (O&M 3/8, migration 999733)

Batch Handover moves a wave of sites (and spare-part lines inside the same
batch) from delivery to O&M. It builds on the existing engines only: sites,
snags (CW/TE), the `warranty_dlp` register, `pmo_contracts`, warehouse items,
audit and the one `automation_event_outbox`. No parallel engine or queue.

## Activation

Off by default. A System Admin enables it in Settings > Registers > Batch
Handover (`om.batch_handover`: `enabled`, `dlp_months`, `hypercare_days`,
`readiness_threshold`; reason, step-up and If-Match, audited). While off,
every handover door refuses.

## Flow

1. Create a batch with a trigger: `PAC`, `HOTO`, `FAC` or `LEGACY`.
2. Add items: sites, and spare lines (`item_kind: spare`, warehouse item or
   reference, quantity) inside the same batch.
3. Freeze each item's dossier: links plus per-document `sha256` hashes. The
   pack is covered by one `dossier_hash` and is immutable afterwards;
   re-freezing identical content is idempotent, different content is refused.
4. Decide each item independently: `ACCEPT`, `ACCEPT_WITH_SNAGS` or `REJECT`.
   The last two always need a reason. Rejecting 1 of 5 never touches the rest.

## Trigger effects

- **PAC** accept: starts the DLP counter in `warranty_dlp`
  (`start_basis: PAC`, configured months, idempotent per item) and transfers
  operational responsibility only (`sites.operational_status`). The contract
  does not move and retention stays held.
- **HOTO / LEGACY** accept: requires a frozen dossier, transfers operational
  responsibility, starts hypercare. No DLP, no contract, no retention.
- **FAC** accept: requires a frozen dossier, the O&M sign-off (name + date)
  and **zero open critical snags across CW and TE**. Only then the contract
  transfers (`pmo_contracts.om_transferred_at/by` + a
  `handover_transferred` contract event), the retention hold is released, and
  `fac_date` is stamped on the running DLP record.
- Any acceptance with open critical snags is refused; `ACCEPT_WITH_SNAGS`
  needs at least one open (non-critical) snag.
- A spare acceptance transfers custody only.

## Readiness, Go/No-Go, hypercare

`GET /handover-batches/{id}/readiness` computes the score live from open
CW/TE snags, the frozen dossier and the configured threshold; any open
critical snag means `NO_GO`. Hypercare runs from the acceptance date for the
configured days (batch override wins) and is reported per item.

## Events

Every decision and dossier freeze writes an audit row and one idempotent
Outbox row (`source: batch_handover`, dedupe key per item + decision) in the
same transaction. Replaying the same decision changes and emits nothing.
