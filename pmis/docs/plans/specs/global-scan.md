# Spec: global Scan and scan everywhere (item 3 of the 2026-12-01 list, migration 1485, contract 0.15.1485)

## Goal
One Scan button in the top bar that opens a record from a scanned code, and scan accepted in the search boxes that already take one. The code resolves against the copy on the device through the shared `scanTarget` helper (#1558): exact match only, so scanning ANT-9 never offers ANT-900.

## Design
- One setting `scan.everywhere` {enabled}, off by default, guarded like the other switches (`settings_guarded_keys`; changes only through `admin_save_scan_everywhere`: System Admin, reason, step-up, If-Match, audit). `scan_everywhere_json()` returns it; `GET /scan-settings` serves the non-secret switch to any signed-in user.
- While it is on, the top bar shows a Scan button next to the search. It reuses the camera dialog of `ScanButton`. The scanned text is resolved in order:
  1. A link of this application opens its page; a link of another site is never followed.
  2. `scanTarget(raw, candidates)` over the device copy: the warehouse items (code, with the QR label `kind:code` forms the helper parses). One match opens the record (an item opens `/warehouse?q=<code>`, the same page its QR label points to). Several matches offer a chooser. No match shows the helper's message "No match for this code in the copy on this device. Sync now, or type it." (`scan.not_found`), and the person can type it into the search instead.
- The command palette takes a scanned code into its search box (a scan in a search box stays a search; the exact-code rule belongs to the resolver, not to typing).
- The Warehouse Items and Stock tabs already take a scan into their search; nothing changes there. The Movements and Dispatch tabs have no free-text search today (status filters only), so there is no box to accept a scan; adding one is a separate decision.
- Candidates come from the queries the page already has (`useWhItems`), so the resolver stays offline-pure: no new endpoint, no server round-trip per scan.

## Not in this change
- No resolver of our own (the shared `scanTarget` of #1558 is the only one), no new search box on tabs that have none, no token or signed link, no change to who can open a record.

## Tests
Web: setting (step-up, version, validation), Settings screen, the top-bar Scan button (link open, exact match opens the item, ambiguous chooser, not-found message), the palette scan. SQL and API tests are not run locally (no database); CI is the first run.
