# PR 2050: U-21 parties picker, step 1

Status: built. Read only. No migration, no table, no role, permission or setting key. Contract 0.15.4033 (additive).

## Problem
Screens that need "a person or a company" (a responsible party, a contact, a counterpart) each wire two pickers: `GET /users/picker` for people and a separate lookup for companies. The unification work (U-21) needs one control that asks once and gets both, without widening what anyone can see.

## Change
- New `GET /parties/picker?q=&kinds=` (`pickParties`). `q` is 2 to 100 characters; `kinds` is `person`, `company` or both separated by a comma (default both).
- People come from the same reader as `GET /users/picker`: any signed-in user, name and employee ID only, never email.
- Companies come from the active rows of `external_parties` and are returned only to a caller who holds `contractors` view (the same check the global search makes).
- Each item is `{ party_kind, id, display_name, code }`. `code` is the employee ID of a person or the company type of a company.
- At most 20 items per kind, companies ordered by name then id.
- Registered in the mock auth list (`realApi.ts`) and the sign-in test list, and in `schema.d.ts` and `openapi.yaml`.

## Decisions
- A kind the caller may not read is left out of `kinds` in the answer; it is not refused. One control can always ask for both and show what it got.
- People are the output of the existing users reader, so the two pickers never disagree on ids or order.
- Nothing is stored. No right moves; the contractors check is the existing one.

## Not done
- No web control yet (this is step 1: the endpoint and its contract).
- No merge of person and company into one record, no search on email or phone, no paging beyond the 20-per-kind cap.

## Tests
`apps/api/test/parties-picker.test.ts`: a person is found like `/users/picker` and no email is returned; a short query or an unknown kind answers 422; the people list equals `/users/picker` (same ids, same order); companies appear only for a caller with `contractors` view.
