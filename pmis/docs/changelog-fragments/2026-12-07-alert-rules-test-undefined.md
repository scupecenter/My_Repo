## 2026-12-07: fixing the type error in the alert-rules test
**Fix**
- In `alert-rules.test.ts` line 263 reads `[0].message` without a guard, so the type check fails (TS2532). It became `[0]?.message`. No behaviour change and no migration, setting or permission.
