# Plan: behaviour tests for #249, #266, #287, #459

1. One new suite per PR (see the spec `docs/specs/missing-behaviour-tests-249-266-287-459.md`), seeded through the existing test helpers (teams, actors, parties), against the real database; the register-facing suites share the advisory lock 770101, regions 7 (orders/derive) and 4 (dashboard card, section names).
2. No production code, migration, contract or permission changes; the only contract edit is the history line.
3. CI runs the suites (no PostgreSQL in the build environment).
