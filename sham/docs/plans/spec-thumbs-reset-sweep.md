# Spec: Data-reset sweep of thumbs/

Status: DRAFT-SPEC. This PR holds the agreed details only. Code is built into this same PR later.

Carrier check (2026-12-04, against main and open PR heads): built and merged, #497 (data-reset sweep of thumbs/ and removal on withdrawal).

## Agreed requirements
- Generated thumbnails live under the thumbs/ key prefix beside the originals (derived data, never a source of truth).
- The data-reset plan must sweep thumbs/ so a reset leaves no orphan thumbnail.

## Standing rules that apply
- No isolated feature: connect it to search, filters, saved views, audit, permissions, export, the data-reset plan and Settings.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; a real-stack EN and AR walkthrough with screenshots is required for UI work.
- Additive migrations only. Hide, never delete. No new table without an entry in the data-reset plan.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit; the changelog entry, contract version and migration number go in the PR body.

## Source
Brief from the project lead relayed 2026-11-27 11:03 (Africa/Tripoli); list named as "next PRs" in the gallery web PR body (#364); order to implement all remaining work 2026-11-27 19:06; spec PR requested 2026-11-27 21:36.

## Numbering reserved
Migration: 0470-0489 range (assigned 2026-11-27 19:09). Take the next free number inside it at build time; re-check live before merge.

## Open details to confirm before build
- Whether the sweep also runs on single-item withdrawal or only on full reset.
