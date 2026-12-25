# AUTO-02/03/04 automation suite (0.15.12701, migration 12701)

- AUTO-02 predictive SLA alerts: configurable lead hours (default 48/24) for
  PTW/HSE/DLP/PMO-gate expiry, existing Teams/Slack/in-app channels, signed
  single-use one-tap approval.
- AUTO-03 zero-touch signed compliance PDF packs on committee, stage-gate and
  project-closure decisions (minutes, attendance, decision, approval chain,
  audit), archived with SHA-256 + signature.
- AUTO-04 nightly PMIS/ERP/Jira reconciliation, reported only on difference.
- All off by default; full settings in Settings > Alerts > Automation suite;
  Jira token sealed write-only. Additive; no new permission or registry key.
