# One helper for download headers (S-7 of the security review, no migration)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Every file download now gets its headers from `downloadHeaders()` in `documents/naming.ts`: Content-Type, Content-Disposition (attachment by default; inline only for images the browser shows directly), Cache-Control (no-store by default; the public image assets pass their cache line) and `X-Content-Type-Options: nosniff`. Twelve routes were migrated (templates, master-import, calendar ics, me calendar, logs activity, daily plan, register columns, ui-identity and login-page public assets, library template HTML, announcements CSV, dashboard export). `test/download-headers.test.ts` fails the build when a controller sets Content-Disposition or nosniff itself or hands StreamableFile its own disposition, so a new download route cannot forget.

Upload content checks were verified already unified and were not changed: `documents/sniff.ts` decides the type from magic bytes (the typed name and the browser MIME are never trusted) with a per-slot format allowlist, and the xlsx/ics imports go through `guardXlsx` and strict parsers. The library's HTML templates accept UTF-8 HTML only. Zip-bomb caps exist for imports (PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES); EXIF reading of photos is intended.

## Data reset

No new table or setting.
