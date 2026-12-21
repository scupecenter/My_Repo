# How access works, and why a person cannot see something (N-047)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

A closed panel on the Assignments page (Access). Open it to see one short diagram, four steps: role, profile, regions and modules, what the person sees. Below it, "Why can't this person see this?": pick a person, a module and optionally a region, and it names the first thing that stops access: no assignment, assignments ended, module not in the assignment, region not covered, or the profile does not tick View. If the assignment uses the role's default profile it says so and points to the role.

- Display and explain only. It reads the existing assignment, profile and catalogue lists. The server still decides every access; nothing is granted, changed or saved.
- Logic in `lib/accessExplain.ts` with tests.

No new endpoint, no migration. English and Arabic.
