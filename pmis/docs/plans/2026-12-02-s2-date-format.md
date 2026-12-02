# Plan: S2 date format
1. Migration 2774 patches the two appearance functions in place (idempotent).
2. API: three enums in ui-prefs.ts and the contract.
3. Web: lib/format.ts holds the prefs; appearance.ts sets them with the rest of the appearance; call sites use the helpers.
4. Tests: lib/format, appearance, i18n, ui-identity (API, CI).
5. Follow-up: convert the remaining ad-hoc date call sites.
