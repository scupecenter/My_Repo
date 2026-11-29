# Inbox pattern

- `InboxShell` lays out list and preview; `useAutoSelect` selects the first item when Settings says so.
- `Inbox` gains a preview pane (title, kind, time, body, Open, Done, Later); row quick actions and the bulk bar are the existing triage ones.
- `Approvals` moves onto the shell with the same list, detail and actions.
- My Work keeps its task drawer as the preview (it already opens the task with its actions).
- Settings: ui.features section `inbox_pattern` (migration 1048): `preview`, `auto_select`.
- Tests: inboxPattern.test.tsx, inboxTriage.test.tsx, approverStandIn.test.tsx, Playwright inbox-pattern.spec.ts.
