# Spec: Data-reset sweep of thumbs/

Status (checked against main 2026-12-09): 3 of 4 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Open detail: whether the sweep also runs on single-item withdrawal or only on full reset. Missing: note says removal on withdrawal was merged in #497; no code line for the single-item case was located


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
Brief from the project lead relayed 2026-11-27 11:03 (local time); list named as "next PRs" in the gallery web PR body (#364); order to implement all remaining work 2026-11-27 19:06; spec PR requested 2026-11-27 21:36.

## Numbering reserved
Migration: 0470-0489 range (assigned 2026-11-27 19:09). Take the next free number inside it at build time; re-check live before merge.

## Open details to confirm before build
- Whether the sweep also runs on single-item withdrawal or only on full reset.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Generated thumbnails live under the thumbs/ prefix beside originals as derived data | apps/api/src/settings/data-reset-files.ts: thumbs/<middle path>/<last>-s<px>-<format> |
| 2 | Data-reset plan sweeps thumbs/ so a reset leaves no orphan thumbnail | data-reset-files.ts thumbnailsOf the given source keys (merged #497 per note) |
| 3 | Numbering reserved 0470 to 0489 (no migration needed by this item) | 0470 to 0477 exist on main for the media work; this item added no migration of its own |
