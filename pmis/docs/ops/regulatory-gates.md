# Regulatory approvals as gates (GR-9, migration 1140)

Adds the permit types Frequency License, Aviation Height Clearance and Environmental Permit and links RF & Design to the permit records. The permit register already tracks status and expiry.

Rollout: Applies to: Permits & HSE (new types, usable like every permit type) and RF & Design (three link fields, declared links with same-site check, enforce off). The old text fields frequency_license_ref and hld_ref are kept. NOT applied here, named follow-up: making each approval a condition of a phase gate. Gate conditions live in the workflow rules (phase_gate_rules.conditions) and change the workflow definition; the follow-up needs the choice of which gate each type blocks (default proposal: the gate before On-Air) and goes through the Settings gate editor, not a code change.
