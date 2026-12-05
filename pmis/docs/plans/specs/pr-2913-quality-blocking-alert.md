# Alert kind quality_blocking (RG-QI, D33)

Status: built in this PR.

## Requirement

Stories-registers RG-QI: an unreleased Hold point, an NCR that is not closed, or an open Major snag blocks its site. Registers-and-streams section 3.9: a blank severity counts as Blocking.

## What this PR builds

- One more alert kind for the generic alert rules, `quality_blocking`, with no parameters. It fires once per current, not voided Quality record that blocks its site. The period is once and the target is the record id.
- A record blocks when it is open (Closed / Released date empty, result not N/A) and is an ITP record whose Point Type is Hold, an NCR, or a snag whose Severity is Major or blank.
- Placeholders in the message: `{{record}}`, `{{site}}`, `{{reason}}` (hold, ncr or snag). It tells the people of the rule's audience and changes nothing itself.
- Migration 2913 (the PR's own number) with the mirror `db/sql/2913_alert_quality_blocking.sql`. The kind list of the table, `alert_rule_params_errs()` and `alert_rules_run()` are patched in place and idempotently. No table, no new function, no grant, no permission.
- The ready-made rule template `qi-itp-blocking` over the existing `result_failed` kind (Rejected or Fail).
- Contract, mock, EN and AR labels, tests (`alert-rule-template-qi-blocking.test.ts`, `alert-rules.test.ts`, `alert-rules-api.test.ts`).

## Not built here

The Readiness D ("ITP Hold") and T ("Closure Ready") columns as calculated fields are not changed by this PR; they need their own change to the Readiness and Handover register. Listed in HANDOVER.
