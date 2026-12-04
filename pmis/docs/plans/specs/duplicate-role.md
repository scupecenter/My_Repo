# Duplicate role / profile (N-046, part 1)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

Web-only: `from` prop on RoleForm and ProfileForm, Duplicate icon button (Tip + aria-label, EN/AR `roles.duplicate*`). No permission logic change; the create endpoints are unchanged. Test: `pages/duplicateRole.test.tsx`. Part 2 (saved assignment templates: role, level, regions, modules, dates) needs a table and API and is a separate stacked change.
