# Identity defaults and visible design (2026-12-16)

- The display name setting (Settings > Identity) carries the default
  `Telecom Site Delivery Workspace`; a name an admin set stays exactly as set.
  The tab title and the installed-app manifest read the same setting.
- The visible UI designs are `current`, `sapphire`, `executive`, `field`,
  `obsidian`, `sahara` and `primer` (Settings > Identity, My profile). A
  stored choice keeps the same design.
- Upgraded installs keep working: environment variables, request headers,
  browser storage and cookies read the alternate names they may still carry,
  and new writes carry the canonical prefixes.
