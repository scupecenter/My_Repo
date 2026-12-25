# Programs part 1 — core and security (999770)

Programs / البرامج as an optional layer over the existing `pmo_programmes`
and `pmo_programme_projects` link (no new program table, no
`projects.program_id`): scoped `PROGRAM_MANAGER` / `PROGRAM_DIRECTOR` /
`PROGRAM_SPONSOR` / `PROGRAM_COORDINATOR` positions in the existing roles
engine, checked inside every program door under FORCE RLS; benefits linked
once per benefit; program and portfolio rollups reconciled with
`double_count` 0; one platform scope helper for the shared services with
AI/Ask `can_execute=false`. Contract 0.15.999770.
