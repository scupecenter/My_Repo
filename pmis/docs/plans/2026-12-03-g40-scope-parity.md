# Plan: scope parity test (gap 40)

Spec: `docs/specs/g40-scope-parity.md`.

1. Export `READ_PREFIXES` from guest-routes.ts.
2. `apps/api/test/scope-parity.test.ts` reads the two SQL lists and compares with the TS lists.
3. Docs, Arabic changelog fragment, handover and relations-map lines.
