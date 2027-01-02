# Empty and loading states (N-017)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Reuse `EmptyState` and `QueryFallback` from `components/States.tsx`. Six pages: Roles, ContractorPerformance, settings/Rules (versions), RegisterLinksPanel, RegisterStatePanel, NumberSequences. EN and AR keys added. Test: `pages/emptyStates.test.tsx`. Connections: Settings, registers, rights unchanged.
