# G-B04 (3 of 3): entry-time validation for the issue/risk/meeting/lesson links

Date: 2026-12-05. Owner: Muse. Review: registers best-practice review 2026-12-05, §2.7 (G-B04).

## Problem

Same as 4210 (G-B04: landed links with no enforcement path at all). This PR covers the 6
issue/risk/meeting/lesson links — meetings to the issue, risk and change they are about, risks to
the meeting that raised them, and lessons to the incident and issue they come from.

## Decision (rule 3)

Same pattern as 4210: one hand-written entry-time trigger function with an explicit allowlist,
following `b_invoice_links` (406:80) / `b_fa_advance_link` (406:39); `target_state`,
`target_record_type` and `same_site` read from the declared `register_links` row at run time.

## Build

- Migration 4212: `gb04_issue_risk_link_rules()` + trigger `b_gb04_issue_risk_links`
  (`db/sql/4212_gb04_issue_risk_links.sql`, byte-identical prisma mirror).
  - `meetings.issue_id` → issues (888; a meeting spans sites, same_site false)
  - `meetings.risk_id` → risks (888; same_site false)
  - `meetings.change_id` → change_control (888; same_site false)
  - `risks.meeting_id` → meetings (1082; same_site false)
  - `lessons_learned.incident_id` → incidents (595; same site)
  - `lessons_learned.issue_id` → issues (595; same site)
- Tests: `apps/api/test/gb04-issue-risk-links.test.ts` — trigger exists; bogus/malformed id refused
  at entry; row without the link accepted; empty value cleared.
- Docs: this plan; changelog fragment `docs/changelog-fragments/2026-12-05-gb04-issue-risk-links.md`.

## Out of scope

- `risks.contractor_id` — a contractor/company link (G-B07), AH-71's build; not covered here even
  though it lives on a register this PR touches.
- The generic `enforce` switch (G-B03) — AH-71's.
- The accept path is not covered by the new test (see 4210 plan). No Settings gate. No `HANDOVER.md` change.
