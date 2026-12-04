# Dashboard phone test: name what overflows

Status (checked against main 2026-12-04): not confirmed. No code or test with a matching name was found; read the code for the current behavior.

Test only. When `e2e/dashboard.spec.ts` "main dashboard on a phone" finds the page wider than the 390 px screen, its failure message now lists up to eight elements that reach past the screen edge and are not inside a scroll area (tag, test id, right edge, first 30 characters of text). The pass condition is unchanged (overflow of at most 1 px).

Why: the test failed on several pull requests in CI with 39 px of overflow and passes locally, so the failing element was unknown.

No screen, endpoint, migration, setting or contract change.
