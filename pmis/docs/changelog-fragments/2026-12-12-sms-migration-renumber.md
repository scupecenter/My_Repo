# 2026-12-12 — SMS channel migration renumbered 9620 to 9650
**Fixed**
- The SMS provider migration is now 9650 (contract 0.15.9650). Number 9620 collided with the Slack channel (#3883, created first, keeps 9620)
  and the task due reminder (#3885, renumbered to 9629 on 2026-12-13). The renumbered migration also preserves the
  `custom` provider for admin-defined channels in the table check and the save door, so applying
  it after the custom-channel work does not remove that choice. Mirror byte-identical; spec,
  changelog and HANDOVER move with it. No behaviour change; the channel stays off by default.
