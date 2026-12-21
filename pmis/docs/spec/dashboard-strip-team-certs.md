# Alerts strip: team safety certificates (FINAL-D3 follow-up)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

**Covered.** The alerts strip (0.15.1070) read the setting `expiry.radar` only, so the safety certificates of contractor teams (`external_teams.safety_cert_expiry`, watched by `contractors_daily_alerts`) were not in it. The strip gets one more chip, "Team safety certificates", with the expired count and the count ending within `contractor_rules.safety_cert_lead_days`. It links to the Contractors register.

**What is already in the strip on main.** Permits and HSE, leases (acquisition), Grid Power billing conversion and tools calibration through `expiry.radar`; failed jobs and link health for a System Admin. Training records join the radar with PR #969 and warranty and DLP with PR #973 (seeded in `expiry.radar` by PR #1262); no strip change is needed for them.

**Excluded.** Project status, the hubs and the client view are other rows. No new setting: the lead time is the existing contractor rule. No change to who may see what.

**Connections checked.** `contractors_daily_alerts` (same dates, same lead time), the Contractors register view right (`wf_actor_regions('contractors', 'view')`), `AlertsStrip` in the contract and the mock handler.

**Permissions.** `external_teams` is readable by the definer role only, so one definer function `dash_strip_team_certs()` does the count (fixed search_path, no PUBLIC execute, EXECUTE for the app role). A caller without the Contractors view gets null; a regional caller counts the teams whose Contractors record sits in those regions; a team with no record counts for an all-regions caller only.

**Rollout.** Applies to: the dashboard alerts strip for every caller who may view the Contractors register. Does not apply to: callers without that right (nothing shown), the client view and hubs (not part of this change). No option to switch on: it is a read of data the system already keeps, shown only when something is due.
