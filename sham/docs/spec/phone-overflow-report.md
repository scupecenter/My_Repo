# Dashboard phone test: name what overflows

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Test only. When `e2e/dashboard.spec.ts` "main dashboard on a phone" finds the page wider than the 390 px screen, its failure message now lists up to eight elements that reach past the screen edge and are not inside a scroll area (tag, test id, right edge, first 30 characters of text). The pass condition is unchanged (overflow of at most 1 px).

Why: the test failed on several pull requests in CI with 39 px of overflow and passes locally, so the failing element was unknown.

No screen, endpoint, migration, setting or contract change.
