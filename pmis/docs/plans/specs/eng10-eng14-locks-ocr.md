# Site and document locks (ENG-10) and OCR of scanned documents (ENG-14)

## Covered
- Locks for sites and document slots through the existing locks mechanism: lock buttons on the site page and in Documents, plus an entity-locks settings screen. Off by default.
- OCR options of scanned documents on top of the N-090 pass (migration 1471): languages, pages, largest file, files per run, saved by a System Admin with a reason and If-Match. Off by default through the N-090 switch.

## Excluded
- No new table, no new role, no change to row policies or table grants; no deployment.

## Connections checked
- Existing locks mechanism; settings persistence; i18n EN/AR; document search index reads OCR text only when the feature is enabled.

## Docs
- Changelog fragment `2026-12-01-eng10-eng14-locks-ocr.md`; spec note `docs/plans/2026-12-01-eng10-eng14-spec.md`.

## Registers adjusted
- None.

## Rollout
- Migrations 1470 and 1471 with byte-identical db/sql mirrors, additive only. Both features ship off by default. Not run locally; CI is the first run.
