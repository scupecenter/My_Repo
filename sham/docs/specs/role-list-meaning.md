# Role list: meaning column (N-041)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The Roles list shows a short "Meaning" column beside the role code. It is the role's own description in the reading language, with the other language as the fallback. The people count column already exists (`active_assignment_count`) and is unchanged.

- Source: `description_en` and `description_ar` of the role, already returned by `GET /roles`. No new endpoint, no migration, no permission change.
- Settings, Screens, Records has the switch "Show the meaning of each role on the Roles list". On by default, saved in this browser.
- English and Arabic. Display only.
