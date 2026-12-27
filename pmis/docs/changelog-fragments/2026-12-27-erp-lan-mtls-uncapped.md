# ERP LAN/mTLS transport + uncapped mirror (#3336, migration 999505)

On-premise SAP/Oracle now activate from Settings: `lan_allowlist` (exact
hostname/IP/CIDR) opens LAN addresses through the one pinned transport
(loopback, link-local/cloud-metadata, multicast and reserved stay blocked
even when allowlisted; DNS answers are pinned per attempt), and
`mtls_enabled` presents the client certificate sealed in the secret
envelope ({secret, mtls_cert, mtls_key, mtls_ca}, partial rotation merges,
never returned; private CA added to verification, never a substitute).
The mirror snapshot is the whole mirror: `erp_mirror_apply` /
`erp_entity_mirror_apply` lose the `p_limit`/`max_items_per_run` cap
(capped signatures dropped) and the SAP/Oracle native read paginates to
the end like the generic read. The last bare `fetch` in the integrations
service (Slack webhook, check-then-fetch DNS rebinding) moves onto the
pinned transport; ERP files carry no bare fetch.
