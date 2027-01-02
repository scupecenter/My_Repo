# PMO pack version register and archive (C1-9, migration 10300)

Items: "Version history for PMO packs (what changed between two packs)" and
"Archive of scheduled PMO packs (browse past packs)". Depends on R1-1 and R1-3
as specified; neither exists on main yet, so this PR codes against the
spec-named interfaces and stands alone.

## Data

- `pmo_pack_versions` (migration 10300, mirrored in Prisma): one row per pack
  version. `pack_key` + `version_no` unique, immutable (update trigger refuses).
  RLS enabled and forced; read for the app roles, writes only through the
  record function.
- `pmo_pack_version_record(...)`: assigns the next version number, enforces the
  per-pack cap (`reports.pack_versions_per_pack`, 12) and the retention window
  (`reports.pack_archive_retention_days`, 365 days) by purging the oldest
  versions past either limit, and audits the record and any purge.
- `pmo_pack_version_diff(pack, a, b)`: numeric leaf differences (top-level
  numbers and numbers one object deep), with change, percent change and a
  major flag at or above `reports.pack_major_change_threshold_pct` (10),
  ordered by size. Only keys present in both versions are compared.
- `pmo_pack_archive_json(...)`: the archive browse (scope, kind, date range,
  text search over pack key and scope reference), with the re-send switch.
- Settings seeded: `reports.pack_versions_per_pack` (12),
  `reports.pack_compare_enabled` (false),
  `reports.pack_archive_retention_days` (365),
  `reports.pack_major_change_threshold_pct` (10),
  `reports.pack_resend_enabled` (false).

## API (`/reports/packs`)

- `GET /reports/packs/versions?pack_key=&limit=` — versions, newest first.
- `POST /reports/packs/versions` — record a version (dashboard export grant).
  The snapshot carries `spec` (the export body) and `recipients` (user ids) so
  the version can be re-sent.
- `GET /reports/packs/versions/:packKey/:version` — one version with its
  snapshot; opening it is audited.
- `GET /reports/packs/compare?pack_key=&a=&b=` — the differences with a
  summary (total, major, top five). Refused when comparison is switched off.
- `GET /reports/packs/archive?...` — the archive browse.
- `GET /reports/packs/archive/:id/download` — the preserved snapshot as JSON.
- `POST /reports/packs/archive/:id/resend` — re-sends the pack: schedule owner
  or System Admin only, re-send switch on, every recorded recipient must still
  be an active user, and the stored export spec is re-run through the normal
  Master export start path (same rights, region rules, audit, mail notice and
  download). Audited with the reason.

Reads need the dashboard view; recording and re-sending need the dashboard
export grant.

## Web

- `/reports/packs` (`PackArchivePage`): filters, the archive table, the
  version detail with its snapshot, the two-version comparison, and re-send
  with a reason.
- `packDiff.ts`: the same change ordering the API returns (biggest percent
  change first).

## Notes and limits

- The delivery log of the report schedules (R1-1) and the run snapshots (R1-3)
  do not exist on main yet. The archive reads this register; when they land,
  their rows join the same archive by pack key and as-of date. No interface
  was invented: the register, the function names and the setting keys are the
  ones the proposal names.
- The original-format file of an archived pack is re-issued by re-sending it
  (the export runs again in the same format); the download serves the
  preserved snapshot JSON, which is what makes "as it was" verifiable.
- The major-change notification to the portfolio board is the threshold flag
  on the comparison (the board notification itself belongs to the notification
  engine and reads the same flag).
