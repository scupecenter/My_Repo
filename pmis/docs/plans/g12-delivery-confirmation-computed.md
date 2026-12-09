# [DRAFT-PLAN] G-12: delivery confirmation computed

Spec: docs/specs/g12-delivery-confirmation-computed.md. Migration range 3360-3379 (this uses 3360).

1. Migration 3360 (+ mirror): `mat_delivery_computed(p_site)` calling `mat_recon_computed` for the row set, delivered and
   supplied, and adding the DN document detail from the posted movements.
2. API: `MatReconService.deliveryForSite` + `GET /warehouse/reconciliation/sites/{site_id}/delivery` (0.15.3360).
3. Web: `MatDeliveryPanel` in the material reconciliation form (read-only), hook `useMatDeliverySite`, EN/AR strings.
4. Contracts: version entry, path, `MatDeliveryRow`/`MatDeliverySite` schemas; schema.d.ts regenerated.
5. Tests: web vitest (panel renders the computed rows; hidden while off), API (function exists, switch on, anonymous
   call refused).
