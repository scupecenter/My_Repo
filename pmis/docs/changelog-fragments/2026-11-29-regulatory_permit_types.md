## GR-9: Regulatory approvals as gates (migration 1140)

### إضافة
- three regulatory permit types (frequency license, aviation height clearance, environmental permit) in Permits & HSE, and RF & Design fields that link to the permit record that holds each approval.

### Rollout
- Applies to: Permits & HSE (new types, usable like every permit type) and RF & Design (three link fields, declared links with same-site check, enforce off). The old text fields frequency_license_ref and hld_ref are kept. NOT applied here, named follow-up: making each approval a condition of a phase gate. Gate conditions live in the workflow rules (phase_gate_rules.conditions) and change the workflow definition; the follow-up needs the choice of which gate each type blocks (default proposal: the gate before On-Air) and goes through the Settings gate editor, not a code change.
