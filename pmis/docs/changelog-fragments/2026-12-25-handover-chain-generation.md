# Handover chain sequential generation (999712)

- Approved `readiness_handover` (Handover gate: O&M/HOTO date present, no open critical NCR for the site) generates or links one entry `as_built` draft; approved `as_built` generates one entry `warranty_dlp` SiteDlp draft (PAC start from the handover date, months/end from settings); approved `warranty_dlp` generates the mandatory entry `lessons_learned` draft.
- Folded into the existing `outbound_on_register_record()` trigger function: no new table, engine or trigger. One deduped `handover_chain` Outbox event and one audit row per step; settings in `register_definitions.rules.handover_chain`.
