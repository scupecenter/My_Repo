# Role dialog in tabs (N-042)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

The role dialog is split into sections: Basics (code, names, descriptions, active), Defaults (default profile, regions, modules, holds matrix levels) and, for a System Admin editing an existing role, Dashboard and audit (capabilities, dashboard tabs, hide messages inbox).

- Layout only. Every field keeps its id, test id, value and save rule; the hidden sections stay mounted, so nothing typed is lost when switching and one save sends the same body as before.
- No new endpoint, no migration, no permission change. The Dashboard and audit section is still shown only to a System Admin.
- English and Arabic. Keyboard: the section buttons are a tablist with selected state.
