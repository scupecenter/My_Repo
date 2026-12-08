# Empty and loading states (N-017)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/components/States.tsx` (`EmptyState`, `QueryFallback`), `emptyStates.test.tsx`.

Reuse `EmptyState` and `QueryFallback` from `components/States.tsx`. Six pages: Roles, ContractorPerformance, settings/Rules (versions), RegisterLinksPanel, RegisterStatePanel, NumberSequences. EN and AR keys added. Test: `pages/emptyStates.test.tsx`. Connections: Settings, registers, rights unchanged.
