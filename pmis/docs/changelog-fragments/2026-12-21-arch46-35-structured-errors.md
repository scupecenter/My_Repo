# ARCH46-35 — structured errors, no silent catches

- New `structuredError` web library: stable code, severity, retryability,
  redacted context, reporting through the client-error door, and safe
  retry with backoff that rethrows instead of resolving to a fallback.
- `errorReporting` no longer swallows a failed report silently.
- New CI gate `check-silent-catch` with a ratchet baseline generated from
  main (279 occurrences in 152 files): CI fails on any new silent catch.
