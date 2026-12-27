## N-094: SMS and calendar connectors (migration 3830)

### Added
- Two new registers in Settings: SMS connectors (gateway provider, name, service URL, sender identity) and calendar connectors (Google and Outlook: account, calendar id, sync direction, content). Each register has two approval levels and an upload template, like the other registers.
- The two enablement switches connector_sms and connector_calendar, both locked by default (owner decision 2026-12-02: all connectors are locked by default).
- Secrets are not stored: each row names only the environment variable carrying the token.

### Rollout
- Applies to: the two connector registers and the two switches only. Does not apply to: actual message sending or actual calendar sync; each follows its own decision (a named follow-up). No change to permissions, roles or grants.
