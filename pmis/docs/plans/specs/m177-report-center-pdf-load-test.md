# m177: Report Center and PDF load test (spec and test)

Status: built. This PR holds this spec, the opt-in reports mix in `apps/api/test/load-test.test.ts` and `docs/ops/load-test.md`. A test and docs only, no product behaviour. The first real numbers come from the production-like host.

## What exists today
- `apps/api/test/load-test.test.ts` (`LOAD_TEST=1 npm run test:load`, doc `docs/ops/load-test.md`): 100 users, 1000 synthetic sites, mix of six read screens (`/dashboard`, `/dashboard/site-map`, `/project-status?group_by=region`, `/sites?limit=50`, `/search?q=PF`, `/me/profile`), pass when no request fails and p95 is under 2 s. Knobs: users, rounds, think time, pool, sites, late share.
- PDF: `PdfService.renderHtml` (`apps/api/src/pdf/pdf.service.ts`) runs one headless Chromium render at a time through a queue (`slot()`), with a timeout, a row cap from Settings and no network. Caller today: `exports/weekly-pack.service.ts`. Chromium is optional on the host (`PDF_CHROMIUM_PATH`, `PDF_UNAVAILABLE_DETAIL` 503 when missing).
- Exports (`exports/exports.controller.ts`: master export, schedules, download). A branch `feat/report-pdf` and `docs/load-test-save-run` exist; this spec does not touch them.

## Gap
The load test covers only read screens. Nothing measures report generation, exports or PDF render under the same 100-user load, and nothing shows what a PDF queue does when many users ask at once.

## Proposal
1. Extend `load-test.test.ts` with a second, opt-in mix `LOAD_REPORTS=1`: each user mostly keeps the existing mix and, on a share of rounds (`LOAD_REPORT_PCT`, default 5), asks for one report output: a list export (`POST /exports/master` then poll and download) and, when Chromium is installed, one PDF through the same endpoint the Report Center uses.
2. Measure separately from the 2 s page target: p50/p95/max of report generation, queue wait of the PDF slot (time from request to render start), PDF failures and 503s. Report them as extra rows in the same Markdown table (`LOAD_OUT`).
3. Pass rules (proposal): no request fails except the documented 503 when Chromium is absent (then the PDF rows are marked skipped, not passed); read-screen p95 stays under 2 s while reports run; PDF queue wait p95 stays under the PDF timeout; no leftover temp dirs (`pmis-pdf-*`) after the run.
4. Document in `docs/ops/load-test.md`: how to run, how to read the report rows, and that the numbers share one process with the app (a floor, as for the existing test).
5. Run order: last, after the main queue is merged and a production-like host exists, as the owner set for m177.

## Not covered
No change to the PDF limits, the queue (one render at a time) or Settings. No external load tool. No change to permissions.

## Decisions (2026-12-01, Instinct as tech lead; no permission, security or access change)
1. The list export and the weekly pack now; the mix is structured so each future Report Center report is one config entry. The test does not wait for the Report Center to ship.
2. First-run baselines: PDF render p95 under the existing 30 s timeout (the hard ceiling already in `PdfService`), PDF queue wait p95 under 30 s at the 100-user / 5% share. Confirmed or adjusted after the first measured run; they are baselines, not SLAs.
3. The production-like host produces the real numbers (run last, after the main queue merges, as the owner set for m177); a tiny CI smoke variant (a few users, one round, reports share on) keeps the test from rotting and asserts mechanics, not timings.
