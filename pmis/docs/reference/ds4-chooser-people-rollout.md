# DS-4 LI-4: people selects on the Chooser

Every people select that was still a native select is now the Chooser (single choice, type-ahead, keyboard). The people search pickers already used it through `PeoplePicker`.

## Moved

- `pages/Messages.tsx`: new message recipient (the manager and reports list), `new-message-to`; options keep `new-message-opt-<employee id>`.
- `pages/settings/AccessExplanation.tsx`: the user to explain, `accex-user`.
- `components/AccessGuide.tsx`: the person in "why can this person", `access-why-person`.
- `components/TaskGrid.tsx`: the holder filter, `tf-holder` (the "all holders" entry has an empty value).

## Kept as they are

Selects that choose a role, status, level, kind, module, action or sort, not a person (users and assignments filters, notification escalation target, staff visibility kind, role and group). The new device code search on the security screens stays until the owner decides on those screens.
