# Spec: Registers widening by config

Status: DRAFT-SPEC, not built (re-landed 2026-12-03 from a closed PR). It holds the agreed details only; the details below are still open.

## Agreed requirements
- Registers (their columns, widths and fields) widen through configuration in Settings, not code.
- Registers migration range 0430-0449 belongs to the registers owner; any migration here must not use it.

## Standing rules that apply
- No isolated feature: connect it to search, filters, saved views, audit, permissions, export, the data-reset plan and Settings.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; a real-stack EN and AR walkthrough with screenshots is required for UI work.
- Additive migrations only. Hide, never delete. No new table without an entry in the data-reset plan.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit; the changelog entry, contract version and migration number go in the PR body.

## Source
Brief from the project lead relayed 2026-11-27 11:03 (Africa/Tripoli); list named as "next PRs" in the gallery web PR body (#364); order to implement all remaining work 2026-11-27 19:06; spec PR requested 2026-11-27 21:36.

## Numbering reserved
Migration: the range 0470-0489 was assigned on 2026-11-27 19:09 and other items have since used it on main. Take the next free number at build time and re-check live before merge.

## Open details to confirm before build
- Exact fields and registers to widen, and the Settings location.
