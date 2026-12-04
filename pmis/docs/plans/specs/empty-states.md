# Empty and loading states (N-017)

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

Reuse `EmptyState` and `QueryFallback` from `components/States.tsx`. Six pages: Roles, ContractorPerformance, settings/Rules (versions), RegisterLinksPanel, RegisterStatePanel, NumberSequences. EN and AR keys added. Test: `pages/emptyStates.test.tsx`. Connections: Settings, registers, rights unchanged.
