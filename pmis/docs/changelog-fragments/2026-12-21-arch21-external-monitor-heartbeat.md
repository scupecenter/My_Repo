# Architecture item 21: external monitoring heartbeat shipped, off by default

- Settings > System health gains the external monitoring heartbeat slice:
  enable switch, https URL (no credentials), interval and timeout, saved with
  reason + audit (`observability.external_monitor`, migration 12433).
- The worker POSTs status/version/uptime only through the one job gate
  (`external_monitor`); no secrets, no record data, URL never logged.
  Activation is settings-only — no code change, no restart. Monitoring is
  independent of the failing channel: the external monitor alerts when the
  heartbeat stops.
