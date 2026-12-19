# P-08 re-land: PDF engine Arabic fonts, render test and CI job (of #920)

Spec note for PR #1706, extracted from the diff against its base branch (`feat/report-center-base`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: P-08 re-land: PDF engine Arabic fonts, render test and CI job (of #920)
- Base branch: `feat/report-center-base`
- Size: 7 files changed, 93 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- PDF engine, Arabic (`apps/api/test/pdf-arabic.test.ts`)
- is installed when the CI job requires it (`apps/api/test/pdf-arabic.test.ts`)
- renders an Arabic page with an embedded Arabic font and Arabic text (`apps/api/test/pdf-arabic.test.ts`)

## Files
Code:
- `apps/api/src/app.module.ts`
- `apps/api/vitest.pdf.mts`
- `contracts/openapi.yaml`
- `tools/install/install-chromium.sh`
Tests:
- `apps/api/test/pdf-arabic.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-p8-pdf-arabic.md`
- `docs/specs/p8-pdf-arabic.md`
