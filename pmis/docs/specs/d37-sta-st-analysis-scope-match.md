# D37: STA and ST analysis scope match (migration 5156, contract 0.15.5156)

## Requirement
STA and ST are analysis types of task B5 (stage 2 PRE-CW, conditional, done by an analysis provider). Owner answers Q97, Q141 and Q143. Orders with scope STA or ST refused any named team (0043 placeholder: nothing allowed). Since 0061 / 0066 the groups of a specialization and of a scope were limited to CW and TE, so no team could ever be qualified.

## Rules
- The CHECKs on `team_specializations.func_groups` and `team_scope_match_groups.func_group` accept the group `AN` (analysis). `admin_save_team_scope_match` and `team_scope_match_json` are patched in place (anchored, idempotent): a specialization or a scope has up to three groups, and the table reports `groups` CW, TE, AN.
- One specialization `ANALYSIS` ("Analysis provider", Arabic "جهة التحليل", group AN) is seeded inactive. The admin activates it in Settings > Registers > Team / scope match (type its name, save with a reason and a step-up), then picks it in the Contractors register (the list TeamSpecialization is mirrored by the existing sync; the register field has no group filter).
- STA and ST allow the group AN only, when the admin has not set them (no allowed group, no allowed code). CW and TE teams stay refused unless the admin ticks those groups.
- An order with no team is not checked (the provider is verified through the contractor and the contract, unchanged).
- For STA and ST the refusal of `team_scope_problem` says the scope needs an analysis specialization (used by `reg_team_scope_check` at save and submit and by the save warnings).
- Settings shows the AN column, editable by the same writers as before (System Admin or admin.settings edit for all regions, reason, If-Match, audit `team_scope_match_update`, step-up when eligibility changes).

## Not changed
No new table, column, permission key, role or grant. No change to the contractor or contract checks.

## Tests
`apps/api/test/gates-scope-match.test.ts` (STA with no team passes, with a CW or TE team is refused with the analysis wording, with an AN team passes once activated, the admin ticking CW lets a CW team pass, unknown group refused) and `apps/web/src/pages/teamScopeMatch.test.tsx` (AN column, seed ticks, reactivating the specialization by name).
