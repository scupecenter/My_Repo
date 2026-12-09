# Link conflict alert

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Migration 1477 (mirror `db/sql/1477_link_conflict_alert.sql`), API 0.15.1477. Additive, notifications only.

- Rule kind `link_conflict` {register_key?, field_code?, min_rows 1..100000}. Weekly, per declared register link.
- `register_link_conflicts()` counts approved current rows whose linked target record is current and still open (state not approved and not voided). Definer function, no grant to the app role.
- Patched in place and idempotently: the kind list of `alert_rules`, `alert_rule_params_errs()`, `alert_rules_run()`.
- Choice: "closed" means approved, "open" means any state other than approved or voided. The link direction is the declared one (the record holding the link field is the closed one).
- Web: the same register, field and minimum-rows form as the orphans alert; Automation centre line; EN and AR.

## Done (verified 2026-12-09)

- Rule kind link_conflict with register, field and minimum-rows params, weekly per declared link: migration 1477_link_conflict_alert.
- register_link_conflicts() counting approved current rows whose link target is still open: migration 1477.
- Kind list, parameter errors and the daily run patched in place: migration 1477.
- The closed/open and link-direction choices: migration 1477 comments.
- Web form, automation centre line, EN and AR: the alert-rules settings screen.
