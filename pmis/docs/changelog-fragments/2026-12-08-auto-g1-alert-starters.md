## 2026-12-08 (AUTO-3070-GAPS G1): Ready alert rules for all types
**Added**
- Eighteen ready alert rules, one rule for each type of general alert rule. They are seeded disabled, a system admin reviews them in Settings and enables whichever he wants, and any edit or disabling stays saved because seeding does not touch an existing rule. They are seeded in the name of the internal actor "the system" and are not attributed to any user. Migration 9415 is additive, notifications only, with no new table and no change to permissions.
