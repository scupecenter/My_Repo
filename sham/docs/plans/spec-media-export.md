# Spec: Export of a selection of media

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Export a selected set of media, same permissions and region scope as the list: no media export code
- Audit each export: not built
- Settings holds any limit (count, size): not built
- Format (zip with index file) and size limit confirmed: open detail, no answer


## Agreed requirements
- Export a selected set of media items, honouring the same permissions and region scope as the list.
- Audit each export. Settings holds any limit (count, size).

## Standing rules that apply
- No isolated feature: connect it to search, filters, saved views, audit, permissions, export, the data-reset plan and Settings.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; a real-stack EN and AR walkthrough with screenshots is required for UI work.
- Additive migrations only. Hide, never delete. No new table without an entry in the data-reset plan.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit; the changelog entry, contract version and migration number go in the PR body.

## Source
Brief from the project lead relayed 2026-11-27 11:03 (the site time zone); list named as "next PRs" in the gallery web PR body (#364); order to implement all remaining work 2026-11-27 19:06; spec PR requested 2026-11-27 21:36.

## Numbering reserved
Migration: 0470-0489 range (assigned 2026-11-27 19:09). Take the next free number inside it at build time; re-check live before merge.

## Open details to confirm before build
- Format (zip with an index file is the proposal) and the size limit.
