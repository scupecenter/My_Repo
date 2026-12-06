# Plan: quality_blocking alert kind

Status: built in this PR. Spec: `docs/plans/specs/pr-2913-quality-blocking-alert.md`.

1. Patch the kind check, the params check and the daily run of the alert rules in place (migration 2913 and its mirror).
2. Add the kind to the service list, the contract, the mock and the EN and AR labels.
3. Test the template, the kind and its params (no params accepted, unknown params refused).
4. Ready PR; CI is the check.
