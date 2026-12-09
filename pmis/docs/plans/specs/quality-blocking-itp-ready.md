# Quality: calculated Blocking and ITP Ready (AUD-RG-QI-ITP-READY-BLOCKING)

Stories: RG-QI (D19, D54), D33. Migration 8055 (+ `db/sql` mirror).

## Problem
Stories RG-QI say Blocking is calculated (an unreleased Hold point, an NCR that is not closed, or an open Major snag blocks) and ITP Ready is calculated from Quality Inspections (D33). On main no code computes either: the Quality register has no Blocking field, and the dashboard reads `data ->> 'blocking'`, which nothing writes.

## Change
- `quality_is_released(data)`: result Approved, Cleared, Pass or N/A; or a Closed / Released Date with a result other than Rejected or Fail.
- `quality_is_blocking(record_type, data, snag_status)`: Hold point (Point Type Hold) blocks until released; NCR until closed; snag while severity is MAJOR or CRITICAL and the linked QC snag is open, fix uploaded or in review (own result and date when no QC snag is linked).
- `quality_site_itp_ready(site)`: no current, non-voided Hold point of the site is unreleased. No Hold point means ready (D33 wording: all Hold points released).
- API: Quality rows carry `calc.blocking` and `calc.itp_ready`; Readiness & Handover rows carry `calc.itp_ready` only for a caller with Quality view of the row's region (the check reads Quality records).

## Decisions
- Calculated on read, never stored: approved rows are immutable and a QC snag closes later, so a stored value would go stale.
- Reads `register_records` only, so it does not depend on the U-18 table retirement (#2140).
- A saved Hold with a Closed Date but result Fail or Rejected stays blocking.

## Not done
- The dashboard indicator I (`038`) still reads `data ->> 'blocking'`; pointing it at `quality_is_blocking` is a separate change to a large function.
- No web column yet; the web can read `calc` from the row.

## Tests
`quality-blocking-itp.test.ts`: every rule branch of the functions, and a site with real records (Witness/NCR/snag do not affect ITP Ready, release by a new current version, voided and other-site Holds ignored).

## Rollback
Drop the three functions; nothing else references them except the API read, which reverts with the code.
