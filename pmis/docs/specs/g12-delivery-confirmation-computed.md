# [DRAFT-SPEC] G-12: delivery confirmation computed from the posted DN movements

Source: post-installation review 2026-12-02, gap 3 (#980 follow-up); Q7: the confirmation is computed from DN + receipts,
the manual value stays as a logged override. Stacked on #1959 (B2, head 6cfdbbe28), which named this piece as G-12's.

## What is built

A computed delivery confirmation per site and warehouse item, beside the typed delivery fields of the
`material_reconciliation` register (4531: received, shortage, damage, carrier, proof — those stay typed, they are
physical observations):

- **delivered** per item: the posted issue (DN) lines to the site — the `issued` figure of `mat_recon_computed` (3300),
  reused by calling it, never re-computed;
- **dn_count**, **dn_last**, **dn_refs**: the distinct posted DN documents behind the figure, the latest posting date and
  their document numbers;
- **supplied**: the posted receipts into the warehouse (the `supplied` figure of `mat_recon_computed`), the stock the
  site draws on — the receipts half of "DN + receipts".

A typed confirmation over the computed figure is kept on the record and logged with a reason through the existing door
`POST /warehouse/reconciliation/sites/{site_id}/override` (3300, audit `mat_recon_override`). No new write door.

## Reuse only

- Figures: `mat_recon_computed` (3300) is called, not duplicated.
- Switch: rides `warehouse.reconciliation` `computed` (ON by default; Settings > Registers > Derived values). No new switch.
- Access: the caller's own warehouse view, the site 404 rule and the settings conventions of 3300. No right widened.
- UI: a second read-only panel (`MatDeliveryPanel`) beside `MatReconPanel` in the register form.

## New schema

Migration 3360 (+ mirror `db/sql/3360_delivery_computed.sql`, byte-identical): the read function
`mat_delivery_computed(p_site)` (SECURITY DEFINER, EXECUTE to pmis_app, settings convention). No table, column, policy,
role or permission key.

## Out of scope

- Shortage and damage stay typed (physical observations); opening an incident from a damaged delivery is #980's own
  named follow-up, not this item.
- Matching a typed register row to a warehouse item (the register's item is free text today).
