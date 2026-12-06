# Who is working, batch 2: the register avatars (web)

- `components/RegisterPresence.tsx` on the register list (`pages/Register.tsx` `PageHeader context`): the roster of b1 (`GET /presence/editing/register`, `api/presence.ts` `useRegisterPresence`, poll = ui.features polling.presence_seconds, `X-PMIS-Live: 1`) as an avatar stack (Avatar `lists`, up to 5 + a count chip). Hover/focus: Radix hover card (the PersonTag pattern) with the record label, since when (`relTime` exported from `RegisterViews.tsx`) and an Away chip; idle avatars are dimmed. A click opens the record through the register's own `setRecord` (drawer or page, per the V5 open mode).
- The record drawer's `EditingNotice` (0.15.246) gains `presenceKey`: the roster adds an Away chip beside each idle editor's name. The task drawer is unchanged (no register key, no roster call).
- Switches (`api/presenceUi.ts` `useUiPresence`, the uiTree pattern): `presence.registers` gates the stack, `presence.record` gates the Away chips; an off surface never calls the endpoint. The Settings card is b3.
- Mock: `handlers.presence.ts` roster handler + seed fields (`register`, `record_label`, `away`).
- Tests: `components/registerPresence.test.tsx` (stack, hover card, Go to location, Away chip, never-self, EN/AR key parity); Playwright `e2e/presence-roster.spec.ts` EN/light + AR/dark.
- No migration, no contract change (the contract of 0.15.4835 landed in b1). b3: the Settings > Screens > Interface card.
