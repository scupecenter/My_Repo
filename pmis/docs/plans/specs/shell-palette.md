# Spec: command palette recents and actions

- With nothing typed the palette shows Recent (recent sites from the record memory and recent registers, browser-local, at most 6 shown) and Actions (switch theme, switch language - the same switches as the top bar); actions also match a typed term.
- Recents only link to pages the person already opened. Records and companies by ID or title are already covered by the global search; Open saved view comes with shell 5.
- No API, contract or migration change. Tests: `paletteRecentsActions.test.tsx`.
