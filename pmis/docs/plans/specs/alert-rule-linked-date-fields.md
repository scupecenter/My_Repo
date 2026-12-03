# Alert rules that read a date through a link (triggers review gap C.8)
Status: built in this PR. Setting `alert_rules.link_fields`, off by default, System Admin only.

## What
While the setting is on, an alert rule of the kind "A date approaches" (`date_approaching`) may name as its date field a date field of a record the register links to, written `lk_<link field>__<target field>` (the same name shape as the `lk_` filter fields of filter through a link). The date is read from the current linked record, one hop. Example: a GECOL row warned on the PR date of the procurement order it names.

## How it is safe
- Off by default: no settings row means off (`alert_link_fields_on`). While off, a rule that names an `lk_` date field is refused at save (`/params/date_field`), exactly like any unknown date field.
- The switch is a settings write: System Admin, a reason, a step-up, an audit line (`alert_link_fields_update`), and `invalid_transition` when nothing would change (`admin_set_alert_link_fields`, the 0476 convention).
- The catalogue offers the `lk_` date fields only to a System Admin and only while the setting is on; the names are capped (`^lk_[a-z][a-z0-9_]*__[a-z][a-z0-9_]*$`, no `__` inside a part, no trailing `_`, length <= 61, LIMIT 200).
- A reference is valid only while the link and the target date field are live (`alert_link_date_ref_valid`); switching the setting off does not break an existing rule: its evaluations just read nothing for that field and the rule fires less, never errors.
- The read is one hop from the current linked record (`alert_rule_date_value`, STABLE, SECURITY DEFINER with a fixed search path): a plain field name still reads the record's own data; only a well-formed `lk_` name goes through the link.
- The existing `date_approaching` machinery is patched in place with the 0700 convention (`pg_get_functiondef` + `regexp_replace`, anchor-count verified, the migration raises if an anchor moved), so the fire, the dedupe and the notifications are unchanged.

## Not covered
- Other alert kinds do not read through a link; their field params are unchanged.
- No link of a link, and no writing through a link. The evaluation reads with the runner's rights (the alert rules run as the system), same as every other rule.

## Rollout
The setting ships off. Turn it on in Settings, Alerts, Rules when a rule needs a linked date. Rollback: switch the setting off, or revert the PR; rules saved with an `lk_` date field then fail validation on their next edit until the field is changed back.
