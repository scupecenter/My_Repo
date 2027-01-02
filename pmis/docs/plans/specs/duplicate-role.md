# Duplicate role / profile (N-046, part 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Web-only: `from` prop on RoleForm and ProfileForm, Duplicate icon button (Tip + aria-label, EN/AR `roles.duplicate*`). No permission logic change; the create endpoints are unchanged. Test: `pages/duplicateRole.test.tsx`. Part 2 (saved assignment templates: role, level, regions, modules, dates) needs a table and API and is a separate stacked change.
