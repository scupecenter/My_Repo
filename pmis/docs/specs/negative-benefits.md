# Negative benefits (disbenefits) and net benefit

Migration 9925, stacked on 9628. Settings `pmo.negative_benefits_enabled` and
`pmo.negative_benefit_mitigation_required`, both off by default, in the existing PMO system-values
group.

- A benefit carries `benefit_direction` (Positive / Negative from the `BenefitDirection` list).
  Positive benefits are unchanged. A negative benefit records its magnitude in the same value
  fields, plus `disbenefit_description`, `affected_group` and `mitigation_plan`.
- While the setting is off, the Negative direction is refused. With the mitigation setting on, a
  negative benefit leaves entry only with its mitigation plan.
- `net_benefit_value` is signed by direction (realized, else target, magnitude negated), and
  `benefits_net_json(site)` reports positive and negative counts and the net realized and target
  position.
