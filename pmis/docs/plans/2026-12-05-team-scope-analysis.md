# G9: analysis group for STA / ST orders (migration 4218). DO NOT MERGE without the owner's go.

Owner answer Q97 / Q143: STA and ST orders buy analysis from a provider; no CW or TE team is needed; a named team needs an analysis specialization and an explicit scope-match entry; Survey and CW do not qualify.

Change: both func_group CHECKs now allow `AN`; the specialization `ANALYSIS` (group AN, inactive) and the scope rows (STA, AN), (ST, AN) are seeded; `admin_save_team_scope_match`, `team_scope_match_json` and `team_scope_problem` are patched in place; the Settings screen shows an AN column. While ANALYSIS is inactive nothing matches, so behaviour is unchanged until an administrator activates it.

The existing group logic of team_scope_problem already does the matching, so no new rule engine: a CW scope does not allow AN (an AN team is refused there); STA / ST allow AN only. No team stays accepted; the no-contract warning is untouched.

Needs the owner's go because it widens two CHECK constraints and a settings screen. Tests: static shape test, web column test; SQL on PG16 (inactive: nothing changes; STA no team ok; STA with a CW team refused with the new message; STA and ST with an AN team ok; CW scope with an AN team refused; migration repeats).
