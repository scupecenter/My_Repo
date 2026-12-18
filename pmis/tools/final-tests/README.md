# Final test suite (HOLD-FINAL-TESTS)

Built ahead of end of work; executed at end of work. The umbrella spec with the per-item status table is `docs/plans/2026-12-09-hold-final-tests.md`.

## Layout

| Path | What it is |
|---|---|
| `run.sh` | Ordered runner. Runs what the host can run, records the rest PENDING with its precondition. Writes `FINAL_TESTS_OUT` (default `/tmp/final-tests-<date>.md`). |
| `sec-asvs-l3-wstg-checklist.md` | The SEC-ASVS worksheet: OWASP ASVS level 3 chapters plus the WSTG spot checks, one row each, verdict + evidence columns. |
| `report-center-pdf-load.md` | The m177 procedure: Report Center and PDF under load. |

## FINAL-CHECK manual checklist (item 4)

On a throw-away copy of the real data, with the final build:

1. Sign in as each role template used in production; the home screen and the registers open on real rows.
2. Open one record of every main register; its child lists, history and attachments render.
3. Run one export of each kind (XL lanes) and one Report Center report with PDF; open the files.
4. Run the dashboard, site map, project status and search with real volumes; note timings.
5. Run the Settings screens read-only; no save.

Record the pass in the results file of `run.sh`.
