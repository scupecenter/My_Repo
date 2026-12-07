# Gap 34: a delegation limited to modules

Status: built in this PR. No migration, no new table or column.

## Problem
The delegation form has `module_codes`, but the service answered 422 `not_supported`: the field did nothing.

## Design
A delegation is already a set of `(module, action)` grants, and `deleg_covers` lets a grant on a module cover that module and the screens under it (`sites` covers `sites.*`). So "everything on these modules" is every action on each module, stored as grants of a delegation with `is_full = false`. Nothing in the database changes.

- `scope: full` with `module_codes`: the grants are every action (the `PermissionAction` enum) on each module. Unknown modules are refused (`unknown_module`) as before.
- `scope: partial` with `module_codes`: 422 `invalid` on `/module_codes` (a partial delegation lists rights).
- Re-delegation by a non-admin goes through the same `idm_delegate` check as any grant set: each grant must be covered by the parent delegation.
- Read back: a stored grant set that is every action on some modules reads as `scope: full`, `rights: []`, `module_codes: [those modules]`. Any other set reads as before. A hand-made delegation of the same shape reads the same way, which is also what it does.
- Web: the form shows a module picker when scope is Full (EN and AR); the list shows the modules.
- Regions behave as before and combine with modules.

## Not done on purpose
No module limit on rights (partial) delegations: their grants are fixed by the right.
