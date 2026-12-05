# Plan: the per-minute caps render on the Limits screen (contract 0.15.4017, no migration)

1. Web: the fixed group list of the Limits page gains `rates`; en/ar labels (`group_rates`).
2. Contract: `OpsLimitItem` key and group enums catch up with the catalogue of 0563, 0571, 0592 and 0913 (`rate.*`, `registers.custom_max`, groups `rates` and `registers`); schema.d.ts the same.
3. API: the `OpsLimitItem.group` type union matches.
4. Test: the page shows the rates group and the register cap. Docs: HANDOVER, Arabic changelog fragment.
