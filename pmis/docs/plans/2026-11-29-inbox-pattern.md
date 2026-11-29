# Inbox pattern

- `InboxShell` lays out list and preview; `useAutoSelect` selects the first item when Settings says so.
- `Inbox` gains a preview pane (title, kind, time, body, Open, Done, Later); row quick actions and the bulk bar are the existing triage ones.
- `Approvals` moves onto the shell with the same list, detail and actions.
- My Work: optional preview pane of the selected task (setting `tasks`, off by default so the row click keeps opening the task); the task drawer stays the full view.
- Email and phone change requests (Users): preview pane with the same Approve and Reject dialogs (setting `requests`).
- Settings: ui.features section `inbox_pattern` (migration 1048): `preview`, `auto_select`, `tasks`, `requests`.
- Tests: inboxPattern.test.tsx, inboxTriage.test.tsx, approverStandIn.test.tsx, Playwright inbox-pattern.spec.ts.
