# HOLD-FINAL-TESTS: the final test suite

Status: built in this PR (the suite itself). Execution: at end of work, after every plan-phase work item is built and merged. Released by Ahmed 2026-12-09. Product: Sham PMIS.

This is the umbrella suite. Every item keeps its own status in the table below; this page does not collapse them into one verdict. Two items run last, after everything else passed: the F-01 transfer and the S-13b run.

## Entry criteria

- Every plan-phase work item of STATUS.md is built and merged (no open lane PRs except the held ones Ahmed has ruled on).
- A production-like host is available for the load runs (same vCPU and RAM as the sizing result; see `docs/ops/load-test.md`).
- A copy of the real data is available for FINAL-CHECK, on a throw-away database. Never production.

## The items

| # | Item | What it is | How it runs | Status |
|---|---|---|---|---|
| 1 | XL-6 + XL-7 | The export and print lanes close out: every XL-6/XL-7 PR merged, the export screens re-run on the final build | `apps/web` and `apps/api` unit suites; the export smoke list of the XL lane docs | not run |
| 2 | LOAD-1 | Real-server load run: 100 signed-in users, 1000 sites, pages under 2 seconds | `cd pmis/apps/api && LOAD_TEST=1 LOAD_OUT=<file> npm run test:load` on the production-like host (`docs/ops/load-test.md`) | not run |
| 3 | m177 | Load test of the Report Center and its PDF rendering under the same shape of load | `tools/final-tests/report-center-pdf-load.md` | not run |
| 4 | FINAL-CHECK | Real-data check: the final build against a copy of the real data; screens, registers, exports and reports opened on real rows | manual pass on the throw-away copy, checklist in `tools/final-tests/README.md` | not run |
| 5 | SEC-ASVS | Security review: OWASP ASVS level 3 plus the WSTG spot checks | `tools/final-tests/sec-asvs-l3-wstg-checklist.md` (worksheet) plus the db-security suite `tests/db-security/run.mjs` | not run |
| 6 | HOLD-F01-TRANSFER | The F-01 transfer rehearsal, ahead of the real transfer | per the F-01 transfer doc | not run |
| 7 | N-139 | Mobile app check: the mobile app against the final build | manual pass per the N-139 scope | not run |
| 8 | IDENTITY-CENSUS | The identity census, taken at F-01 time | per the census doc, at F-01 time | not run |
| 9 | F-01 transfer | The real transfer | runs last, after 1-8 pass | not run |
| 10 | S-13b | The S-13b run | runs last, with the F-01 transfer | not run |

## Runner

`tools/final-tests/run.sh` walks the items in order, runs what can run on the current host, and writes one results file (`FINAL_TESTS_OUT`, default `/tmp/final-tests-<date>.md`). An item whose precondition is not met on the host is recorded PENDING with what it waits on, never skipped silently. Items 9 and 10 refuse to run unless every earlier item is PASS in the same results file.

## Not in this PR

The runs themselves. Nothing here touches application code, migrations or the contract.
