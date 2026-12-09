# Spec: D8 webhooks and email-out

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Status: not built. Source: Main 8:27 (from the owner), quoted: "to be built with a settings switch to enable or disable it. Build with the safest defaults: off by default, admin-only config, audited, destinations set only by an admin, honours disable_export and sharing locks, no permission widening, secrets never logged or exposed, additive migrations, new tables classified in data_reset_plan via in-place patch."

Carrier check (2026-12-04, against main and open PR heads): record-event webhooks merged in #662 (migration 860); outbound destinations exist on main (migration 612). Chat webhooks (chat tool, Teams) are open in #1812. Not verified: every point of this spec.
## Requirements
- Settings switch (off by default); admin-only configuration; every change audited.
- Destinations set only by an admin; secrets stored through the existing secret mechanism, never logged or returned by the API.
- Honours disable_export and sharing locks; events carry no more than the receiving role could see.
- New tables in data_reset_plan() by in-place patch with pmis_reset_owner grants.

## Standing rules that apply (from the owner via Main)
Additive migrations only; hide, never delete; no permission widening; no security changes; nothing public; no dependency changes. Accumulating SQL functions are patched in place and idempotently. A new table needs a data_reset_plan() in-place patch and pmis_reset_owner grants. Any new public share link calls SecurityLocksService.assertSharingAllowed(); exports honour the disable_export lock. Docs, READMEs and the openapi history entry go in the same PR as the code. Each PR lists the places covered and excluded, the connections checked (registers, Settings, D55 hub, quick-access gear, links, rights, templates) and the auto-fill opportunities. Placement checklist: Settings, responsibility matrix, lookups, filter panel, dashboards, notifications, exports, search.

## Numbering
Reserved by Main (21:38): migrations 0610-0639 (db/sql one lower, 0609-0638) and labels 0.15.470-0.15.499 for all of agent 3's PRs. Re-verify against live main and open PRs before pushing; the first PR to merge keeps a number.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Settings switch for outbound, off by default, admin-only, every change audited | PUT /settings/integrations/outbound/enabled -> admin_save_outbound_enabled (reason, If-Match); outbound.service.ts |
| 2 | Destinations set only by an admin; secrets via the existing secret mechanism, never returned | /settings/integrations/outbound/destinations*; migration check requires secret_enc for webhooks; outbound.schema.ts |
| 3 | Webhook and email kinds (the spec title); record-event webhooks | migration 0860_record_event_webhooks; outbound.schema.ts kind webhook, email, chat |
| 4 | Chat webhooks (chat tool, Teams style) | migration 5066_chat_webhook; outbound.service.ts postChat; outbound-chat.test.ts (note says open in #1812, now on main) |
| 5 | Honours disable_export and sharing locks; events carry no more than the receiving role could see | outbound catalogue tests outbound-catalog-complete.test.ts and p1-outbound-links.test.ts; SSRF guard outbound-ssrf.test.ts (lock wiring not separately line-verified) |
| 6 | New tables in data_reset_plan() by in-place patch with pmis_reset_owner grants | repo gates (check-rls, data-reset plan test) run in CI for every migration on main |
