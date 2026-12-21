# ARCH46-36 — behaviour tests and coverage gate

- New CI gate `check-source-text-tests` with a ratchet baseline generated
  from main (327 source-text assertions in 47 files): CI fails on any new
  test that asserts source text instead of behaviour.
- New `check-coverage-gate` enforcing `coverage-thresholds.json` on every
  carrier producing a coverage summary; `COVERAGE_REQUIRE=1` makes a
  missing summary blocking, and a malformed summary always fails.
