# U-21: Parties (staff, companies, guests)

Source: unification proposal U-21 (unification-opportunities-2026-12-02). Approved by Ahmed; the table merge it names is held for the owner's yes, so this PR is the spec and plan (step 0), docs only.

## What exists (read on main, 2026-12-03)
- People: `users`; `staff_registry` (employee_id key, `hidden_fields` of email and phone, and three visibility tables: `staff_registry_visibility_state`, `_fields`, `_entries`, 141); `guest_accounts` (872); `user_invitations`.
- Companies: `external_parties` (+ `external_teams`, `external_team_specializations` (team_id, code) over the catalogue `team_specializations` (060)); `company_contacts` (744); `company_documents`; `company_onboarding`; `external_party_type_map`.
- Names for matching: `entity_aliases` kinds user and contractor, and the match engine (0931) already searches users, contractors and sites by one scored function.

## What the proposal wants, and the order
1. Read model, no table, no rights change (first, safe): a picker function for "a person or a company" used by forms, aliases and the match engine, returning one shape (`party_kind` person, company or guest, id, display name, code). Each branch keeps the check its own reader already makes (a company list only for who may list companies, people only through the staff registry card rules). Nothing is shown that the caller cannot see today.
2. Visibility: one mechanism instead of `hidden_fields` on the row plus three tables. NOT started: first an exact reading of how the three tables relate to `hidden_fields` (proposal marks this Check; unverified). Any change to who sees a phone or email is a permission decision, so it needs the owner.
3. Twin specialization tables: the proposal says staff and company specializations share a shape. What was read here is the company side only (`external_team_specializations`); the staff twin was not found under that name, so the claim stays unverified until the staff table is named. If it exists, the merge into one table with `party_kind` is the held item (a new table that replaces two).

## Held for the owner's yes (via main)
- The merged specialization table (new table, replaces two, with a data copy and a switch).
- Any change to the visibility rule.
Step 1 needs neither and is the next build.

## Not changed by this PR
Everything. It adds this file, a changelog fragment and one HANDOVER line.
