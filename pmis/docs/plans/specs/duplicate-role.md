# Duplicate role / profile (N-046, part 1)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Web-only: `from` prop on RoleForm and ProfileForm, Duplicate icon button (Tip + aria-label, EN/AR `roles.duplicate*`). No permission logic change; the create endpoints are unchanged. Test: `pages/duplicateRole.test.tsx`. Part 2 (saved assignment templates: role, level, regions, modules, dates) needs a table and API and is a separate stacked change.

## Done (verified 2026-12-09)

- from prop in Roles.tsx line 161 (and the profile form)
- roles.duplicate* strings in Roles.tsx and Profiles.tsx
- pages/duplicateRole.test.tsx (part 2 is a declared separate change)
