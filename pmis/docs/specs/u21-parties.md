# U-21: Parties (staff, companies, guests)

Source: unification proposal U-21 (unification-opportunities-2026-12-02). The table merge it names is held for the owner's yes, so this PR is the spec and plan (step 0), docs only.

## What exists (read on main, 2026-12-03)
- People: `users`; `staff_registry` (employee_id key, `hidden_fields` of email and phone, and three visibility tables: `staff_registry_visibility_state`, `_fields`, `_entries`, 141); `guest_accounts` (872); `user_invitations`.
- Companies: `external_parties` (+ `external_teams`, `external_team_specializations` (team_id, code) over the catalogue `team_specializations` (060)); `company_contacts` (744); `company_documents`; `company_onboarding`; `external_party_type_map`.
- Names for matching: `entity_aliases` kinds user and contractor, and the match engine (0931) already searches users, contractors and sites by one scored function.

## What the proposal wanted, and what the code shows (verified 2026-12-03)
1. A parties read model (no table): built as `GET /parties/picker` (PR #2050, contract 0.15.4033). People come from the `/users/picker` reader, companies for a caller with `view` on `contractors`; a kind the caller may not read is left out. Guests are shown as people: `guest_accounts` is readable only by the definer role, so a separate guest kind would need a definer reader (a rights decision, not taken).
2. Twin specialization tables: **no staff twin exists.** `team_specializations` is the single catalogue (Q292, 065) and `external_team_specializations` (team_id, code) is the join table of external teams only. Searched db/sql, the Prisma schema and `apps/api/src` for another specialization table and found none. Nothing to merge; the "merged table with party_kind" is dropped. The claim in the proposal was an inference that the code does not support.
3. Visibility: the three tables and `hidden_fields` are not duplicates, they are the layers of one documented rule (141): for viewer V and field F of employee E, a registry administrator sees all; otherwise F is hidden when E hides it for himself (`hidden_fields`), or V matches a deny entry (`staff_registry_visibility_entries`), else shown when the default (`..._fields.default_visible`) is on or V matches an allow entry. `..._state` is the singleton version (ETag) of the settings. The rule already lives in one function family (`people_staff_sees`, `people_staff_visibility_json`). Folding `hidden_fields` into the entries would change who sees a phone or email, so it is not done: no change.

## Remaining U-21 work (nothing held)
- Web (built, this branch): a shared `PartyPicker` control over `GET /parties/picker`, adopted in the alias screens (Settings > Template mapping): the target of a company alias is picked from the picker (the name is the target). A person alias keeps the typed email: the picker never returns an email (0.15.4033, the privacy rule above), so no control can fill it. No other form asks for "a person or a company" today: the RMA supplier already picks a party (WH-11, `supplier_party_id`); announcement targets and daily-plan assignees are people only.
- Nothing to build for the specialization merge or the visibility rule (see 2 and 3).

## Not changed by this PR
Everything. It adds this file, a changelog fragment and one HANDOVER line.
