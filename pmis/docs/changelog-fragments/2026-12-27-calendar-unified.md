# Calendar: one system, draft test, full delete, sole outbox

The shared Google/Outlook calendar and the per-person connections are now governed by
the single Calendar catalog card (sealed secrets only, zero environment clients, no
second admin screen). The connection test accepts the unsaved draft and binds its
activation proof to the exact tested fingerprint. Delete removes config, secret,
links, log, connections/tokens, OAuth states and outbox rows. Outbound deliveries
retry and dead-letter only through `automation_event_outbox`; inbound events apply to
the linked task under the configured conflict policy and custom field mapping.
