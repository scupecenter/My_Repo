# m177: Report Center + PDF under load

Goal: the Report Center list and run doors, and the PDF rendering of a report, hold up under the LOAD-1 shape of load (100 signed-in users, 1000 sites).

## Setup

Same host and database shape as LOAD-1 (`docs/ops/load-test.md`): the 1000-site `dash-seed.sql` database, 100 users, `TEST_PG_ADMIN_URL` set, never production.

## Procedure

1. Start the API with the pool sizing of the sizing result (`DB_POOL_SIZE`).
2. While the LOAD-1 mix runs, add a second client loop: 10 users open the Report Center list (`GET` the report catalogue), pick the register report, run it with a region filter, and download the PDF of the result.
3. Record per request: p50, p95, p99, maximum, failures, separately for list / run / PDF.
4. Pass when no request fails and p95 stays under 2 seconds for list and run, and under the PDF budget the Report Center ADR (0016) states for its largest canned report.

## Notes

PDF rendering is CPU-bound; on the production-like host the PDF loop competes with the API for CPU, which is the point of the run. A small developer box gives per-request cost only, not a pass.
