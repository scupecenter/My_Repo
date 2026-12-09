# Empty and loading states (N-017)

Status (checked against main 2026-12-09): 8 of 8 points executed, 0 open.

Status (checked against main 2026-12-04): built, code found: `apps/web/src/components/States.tsx` (`EmptyState`, `QueryFallback`), `emptyStates.test.tsx`.

Reuse `EmptyState` and `QueryFallback` from `components/States.tsx`. Six pages: Roles, ContractorPerformance, settings/Rules (versions), RegisterLinksPanel, RegisterStatePanel, NumberSequences. EN and AR keys added. Test: `pages/emptyStates.test.tsx`. Connections: Settings, registers, rights unchanged.

## Done (verified 2026-12-09)

- Reuse EmptyState and QueryFallback from components/States.tsx: web components/States.tsx
- Roles: web pages/Roles.tsx
- ContractorPerformance: web pages/ContractorPerformance.tsx
- Settings Rules (versions): web pages/settings/Rules.tsx
- RegisterLinksPanel: web pages/settings/RegisterLinksPanel.tsx
- RegisterStatePanel: web pages/settings/RegisterStatePanel.tsx
- NumberSequences: web pages/settings/NumberSequences.tsx
- Test pages/emptyStates.test.tsx: file exists
