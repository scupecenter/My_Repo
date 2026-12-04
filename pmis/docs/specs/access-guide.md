# How access works, and why a person cannot see something (N-047)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

A closed panel on the Assignments page (Access). Open it to see one short diagram, four steps: role, profile, regions and modules, what the person sees. Below it, "Why can't this person see this?": pick a person, a module and optionally a region, and it names the first thing that stops access: no assignment, assignments ended, module not in the assignment, region not covered, or the profile does not tick View. If the assignment uses the role's default profile it says so and points to the role.

- Display and explain only. It reads the existing assignment, profile and catalogue lists. The server still decides every access; nothing is granted, changed or saved.
- Logic in `lib/accessExplain.ts` with tests.

No new endpoint, no migration. English and Arabic.
