# Plan note for PR #1634: Alerts wiring: DigestTab (R11) into Settings > Alerts

Extracted from the diff against `feat/alerts-digest-r11`. It adds no scope. Spec note: `specs/pr-1634-alerts-wiring-digesttab-r11-into-setting.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/alerts-digest-r11`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
