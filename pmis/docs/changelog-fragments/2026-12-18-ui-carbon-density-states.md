## fix(web): Carbon on every screen, three density grades, page states, one settings registry

- Carbon foundation reaches every signed-in screen through the shell app scope
  (device setting, on by default); app rules always exclude the Dashboard
  subtree and Carbon no longer reads the dashboard density or leaks grid rules
  into it.
- Density is three real grades everywhere (comfortable 48px, normal 40px,
  compact 32px) for tables, the dashboard and the foundation; `normal` is no
  longer folded into `comfortable`.
- One interface settings registry declares every interface choice once (key,
  storage, owner, options, default); device extras derive from it and the
  skip link / route announcer are locked accessibility basics, never switches.
- `QueryStates` is the one loading/error/empty/content gate; Portal,
  ExpiryList, MatrixSimulate, EmployeeId, Pending, EnginesHub, SettingsBundle
  and the mock sign-in show their states, and a guard test inventories every
  direct-fetching page.
- CI guard `check-no-primer` fails if the former Primer foundation returns
  through an old carrier merged without restacking onto current main.
