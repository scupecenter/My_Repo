# Workflow Studio: add a task to the open sites (AUTO-GAP2-STUDIOADD)

Status on main (verified 2026-12-16): the checkbox already exists in
`apps/web/src/pages/settings/studio/StudioAdd.tsx` (R-G2). On a published
version it is shown and on by default; on a draft it is hidden. The submit
sends `add_to_open_sites` from the box, and the API applies it to published
versions only. No migration and no new setting are involved.

This carrier originally added a second, preview-gated, off-by-default
checkbox plus a test that mocked a published preview on a draft. That code
was dropped in the wave5 repair: it duplicated the `studio-add-open-sites`
testid, its submit line was corrupted, and its off-by-default semantics
contradicted the behaviour already on main. The carrier is documentation
only and changes no code or test.

Note: the Studio add-task entry is currently gated to draft versions, so
the published-version checkbox is not reachable through that entry today.
Enabling add-task on a published version is outside this carrier's paths
and is not claimed here.
