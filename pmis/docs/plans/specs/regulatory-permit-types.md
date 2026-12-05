# Regulatory approvals as gates (GR-9, migration 5062)

Status: built (migration 5062, mirror `db/sql/5062_regulatory_permit_types.sql`; ops `docs/ops/regulatory-gates.md`).

## Requirement
Three regulatory approvals (frequency license, aviation height clearance, environmental permit) tracked in Permits & HSE, linked from RF & Design, and usable as a condition of a phase gate.

## Built
- Three permit types in Permits & HSE: Frequency License, Aviation Height Clearance, Environmental Permit. The permit register already tracks status and expiry.
- RF & Design (section MW) gets three optional link fields: `frequency_permit_id`, `aviation_permit_id`, `environment_permit_id`, each a declared link to Permits & HSE with the same-site check, enforce off. The old text fields `frequency_license_ref` and `hld_ref` are kept untouched.
- Phase gates: Settings > Workflow > Conditions always offers the three types as the reference of a "permit" condition. No gate carries one until an admin adds it (off by default). The existing permit condition rule applies (an approved and valid permit of that type on the gate date, or not applicable when "accept N/A" is on). No new table or setting; the change shows in the workflow version history.
- Additive only: no permission or security logic change, no grant seeded.

## Tests
`apps/api/test/regulatory-gates.test.ts` (permit types and RF & Design links), `apps/api/test/calc-gates.test.ts`, `apps/web/src/pages/settings/wf/conditions.test.tsx`. API tests need PostgreSQL.
