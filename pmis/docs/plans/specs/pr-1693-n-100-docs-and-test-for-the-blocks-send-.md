# N-100: docs and test for the blocks_send photo switch (no second key)

Spec note for PR #1693, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-100: docs and test for the blocks_send photo switch (no second key)
- Base branch: `main`
- Size: 3 files changed, 32 insertions(+)
- Class: No runtime change beyond strings and docs.
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- document type photo rule: blocks send (`apps/web/src/pages/settings/documentBlocksSend.test.tsx`)
- shows the off-by-default checkbox with its note for a photo type only (`apps/web/src/pages/settings/documentBlocksSend.test.tsx`)

## Files
Code:
- `HANDOVER.md`
Tests:
- `apps/web/src/pages/settings/documentBlocksSend.test.tsx`
Docs:
- `docs/ops/data-quality.md`
