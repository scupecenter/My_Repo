# G-B04 (2 of 3): entry-time validation for the site-chain links

Date: 2026-12-05. Owner: Muse. Review: registers best-practice review 2026-12-05, §2.7 (G-B04).

## Problem

Same as 4210 (G-B04: landed links with no enforcement path at all). This PR covers the 8
site-chain links — acquisition to its permit and RF design, RF design back to its acquisition
candidate, readiness handover to its as-built and quality records, warranty to its as-built and
quality records, and incidents to their permit.

## Decision (rule 3)

Same pattern as 4210: one hand-written entry-time trigger function with an explicit allowlist,
following `b_invoice_links` (406:80) / `b_fa_advance_link` (406:39); `target_state`,
`target_record_type` and `same_site` read from the declared `register_links` row at run time.

## Build

- Migration 4211: `gb04_site_chain_link_rules()` + trigger `b_gb04_site_chain_links`
  (`db/sql/4211_gb04_site_chain_links.sql`, byte-identical prisma mirror).
  - `acquisition.permit_id` → permits_hse (1081, same site)
  - `acquisition.rf_design_id` → rf_design (1081, same site)
  - `rf_design.acquisition_id` → acquisition (1081, same site)
  - `readiness_handover.as_built_id` → as_built (1081, same site)
  - `readiness_handover.snag_record_id` → quality (1081, same site)
  - `warranty_dlp.as_built_record_id` → as_built (1136, same site)
  - `warranty_dlp.snag_record_id` → quality (1136, same site)
  - `incidents.permit_id` → permits_hse (595, same site)
- Tests: `apps/api/test/gb04-site-chain-links.test.ts` — trigger exists; bogus/malformed id refused
  at entry; row without the link accepted; empty value cleared.
- Docs: this plan; changelog fragment `docs/changelog-fragments/2026-12-05-gb04-site-chain-links.md`.

## Out of scope

- Contractor/company links on these registers (`acquisition.owner_company_id`,
  `rf_design.site_owner_company_id`, `warranty_dlp.contractor_record_id`) — G-B07, AH-71's build.
- The generic `enforce` switch (G-B03) — AH-71's.
- The accept path is not covered by the new test (see 4210 plan). No Settings gate. No `HANDOVER.md` change.
